import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { IncomingMessage } from "node:http";

import { askPlotlist, createAskSessionToken } from "../api/_lib/ask-plotlist";
import { EMBEDDING_DIMENSIONS, EMBEDDING_VERSION } from "../lib/plotlist/embeddingDoc";
import { computeTasteMatchPercentsForViewer, getTasteProfile } from "../api/_lib/recs";
import { initDb } from "../api/_lib/db";
import { discoverShows } from "../api/_lib/discovery";
import { loadMemoryHistory, searchMemory } from "../api/_lib/memory-search";
import { createVibeList, runVibeListRefreshTick } from "../api/_lib/vibe-lists";
import { actionHandlers, queryHandlers } from "../api/_lib/rpc";
import { initVectorizeIndex } from "../worker/vectorize";
import { createD1Binding, createMigratedSqlite, sqliteAvailable, type SqliteDatabase } from "./fixtures/sqliteD1";

jest.mock("../api/_lib/env", () => ({ getServerEnv: () => ({ JWT_SECRET: "test" }) }));
jest.mock("../api/_lib/request-auth", () => ({
  getOptionalAuthUser: async () => ({ id: "viewer" }),
  requireAuthUser: async () => ({ id: "viewer", favoriteShowIds: [] }),
}));

jest.mock("../api/_lib/rate-limit", () => ({
  enforceRateLimit: async () => {},
  rateLimitKey: () => "test",
  peekQuota: async () => ({ remaining: 3 }),
  consumeQuota: async () => { throw new Error("Unexpected charge"); },
}));

const describeSqlite = sqliteAvailable ? describe : describe.skip;
const req = { headers: {} } as IncomingMessage;
const originalKey = process.env.GEMINI_API_KEY;
let sqlite: SqliteDatabase;
let stats: { statements: number; reads: number };
let neighbors: number;
let annCalls: number;

function cache(id: number, payload: object, source = "tmdb") {
  sqlite.prepare("insert into tmdb_details_cache values (?,?,?,?,0,?)")
    .run(source + id, source, String(id), JSON.stringify(payload), Date.now() + 60000);
}

describeSqlite("embedding discovery against the migrated catalog", () => {
  beforeEach(() => {
    delete process.env.GEMINI_API_KEY;
    sqlite = createMigratedSqlite();
    stats = { statements: 0, reads: 0 };
    initDb(createD1Binding(sqlite, stats));
    const add = sqlite.prepare(
      "insert into shows (id,external_source,external_id,title,search_text,created_at,updated_at,year,poster_url,genre_ids,tmdb_popularity,tmdb_vote_average,tmdb_vote_count) values (?,'tmdb',?,?,?,0,0,2025,'p','[18]',55,8,500)",
    );
    for (let i = 0; i < 50; ++i) {
      const title = i === 1 ? "The Café" : "Series " + i;
      add.run("s" + i, String(i), title, title);
    }
    neighbors = 50;
    annCalls = 0;
    initVectorizeIndex({
      async query() {
        annCalls++;
        return { matches: Array.from({ length: neighbors }, (_, i) => ({ id: "s" + i, score: 0.7 - i / 1000 })) };
      },
      async getByIds(ids) {
        stats.reads++;
        return ids.map((id) => ({ id, values: [1, 0, 0] }));
      },
      async upsert() {},
      async deleteByIds() {},
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  });

  it("checks providers beyond the first 40, disambiguates person ids and excludes watched saves only for Ask", async () => {
    const payload = {
      "watch/providers": { results: { US: { flatrate: [{ provider_id: 8, provider_name: "Netflix" }] } } },
      last_episode_to_air: { runtime: 24 }, status: "Ended",
    };
    cache(1, payload, "tmdb-person");
    cache(2, { ...payload, last_episode_to_air: { runtime: 90 } });
    cache(3, { ...payload, status: "Returning Series" });
    for (const id of [42, 43, 44, 45, 46]) cache(id, payload);
    sqlite.exec(`
      insert into watch_states (id,user_id,show_id,status,updated_at) values
        ('w1','viewer','s43','watchlist',1),('w2','viewer','s44','watchlist',1);
      insert into watch_logs (id,user_id,show_id,watched_at) values ('l','viewer','s44',2);
    `);
    const args = {
      constraints: { semanticQuery: "mysterious", onMyServices: true, finishedOnly: true,
        maxEpisodeMinutes: 30, similarToShowId: "s45" },
      vector: [1, 0, 0], providers: ["netflix"], limit: 6, exclude: ["s46"],
    };
    const ask = await discoverShows({ ...args, userId: "viewer" });
    expect(ask.ranked.map((pick) => pick.showId)).toEqual(["s42", "s43"]);
    expect(ask.detailsByShowId.get("s42")?.episodeRunTimeMinutes).toBe(24);
    const saved = await discoverShows(args);
    expect(saved.ranked.map((pick) => pick.showId)).toEqual(["s42", "s43", "s44"]);
  });

  it("rescues a title and a named category when the query embedding is unavailable", async () => {
    sqlite.exec("insert into show_facets values ('f','s2','cozy-crime',0.98,1,0)");
    const search = (semanticQuery: string) => discoverShows({ constraints: { semanticQuery }, limit: 5 });
    expect((await search("The Cafe")).ranked.map((pick) => pick.showId)).toEqual(["s1"]);
    expect((await search("Cozy Crime")).ranked.map((pick) => pick.showId)).toEqual(["s2"]);
  });

  it("keeps history private, prefers an in-period watch to a later rewatch and finds missing vectors", async () => {
    sqlite.exec(`
      insert into watch_logs (id,user_id,show_id,watched_at) values
        ('l1','viewer','s1',120),('l2','viewer','s1',210),('l3','other','s3',130);
      insert into watch_states (id,user_id,show_id,status,updated_at) values ('w','viewer','s2','watchlist',125);
    `);
    const history = await loadMemoryHistory("viewer", { startMs: 100, endMs: 200 });
    expect(stats.statements).toBe(1);
    expect(history).toEqual([expect.objectContaining({ showId: "s1", inWindowWatchedAt: 120, lastWatchedAt: 210 })]);
    const result = await searchMemory({ id: "viewer" } as Parameters<typeof searchMemory>[0], { text: "The Cafe" });
    expect(result.matches.map((pick) => pick.showId)).toEqual(["s1"]);
  });

  it("resolves a date-only memory query without sending viewing history to an embedding service", async () => {
    process.env.GEMINI_API_KEY = "test";
    const fetch = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unnecessary network request"));
    sqlite.prepare("insert into watch_logs (id,user_id,show_id,watched_at) values ('l','viewer','s1',?),('m','viewer','s2',?)")
      .run(Date.UTC(2023, 5, 1), Date.UTC(2025, 5, 1));
    const result = await searchMemory({ id: "viewer" } as Parameters<typeof searchMemory>[0], { text: "What did I watch in 2023?" });
    expect(result.matches.map((pick) => pick.showId)).toEqual(["s1"]);
    expect(fetch).not.toHaveBeenCalled();
    expect(stats.reads).toBe(0);
  });

  it("bounds date-only reads to ten unique titles and honors local edges, rewatches and account boundaries", async () => {
    const start = Date.UTC(2024, 1, 1, 6);
    const end = Date.UTC(2024, 2, 1, 6);
    const log = sqlite.prepare("insert into watch_logs (id,user_id,show_id,watched_at) values (?,?,?,?)");
    log.run("before", "viewer", "s1", start - 1);
    log.run("start", "viewer", "s2", start);
    log.run("rewatch", "viewer", "s2", end + 100);
    log.run("end", "viewer", "s3", end);
    log.run("other", "someone-else", "s4", end - 1);
    sqlite.prepare("insert into episode_progress values ('e','viewer','s5',1,1,?)").run(end - 1);
    sqlite.exec(`insert into watch_states (id,user_id,show_id,status,updated_at) values
      ('w1','viewer','s5','paused',0),('w2','viewer','s2','watchlist',0),('w3','other','s2','finished',0)`);
    const read = () => searchMemory({ id: "viewer" } as Parameters<typeof searchMemory>[0], {
      text: "What shows did I watch in February 2024?", utcOffsetMinutes: -360,
    });
    const first = await read();
    expect(first.matches.map(({ showId, status, watchedLabel }) => [showId, status, watchedLabel])).toEqual([
      ["s5", "paused", "Watched Feb 2024"], ["s2", null, "Watched Feb 2024"],
    ]);
    for (let i = 6; i < 50; i++) log.run(String(i), "viewer", "s" + i, start + i);
    log.run("same", "viewer", "s49", start + 999);
    log.run("both", "viewer", "s5", start + 1000);
    const reads: number[] = [];
    initDb(createD1Binding(sqlite, stats, (_, rows) => { reads.push(rows.length); }));
    const latest = await read();
    expect(reads).toEqual([10]);
    expect(latest.matches.map(({ showId }) => showId)).toEqual([
      "s5", "s49", "s48", "s47", "s46", "s45", "s44", "s43", "s42", "s41",
    ]);
  });

  it("rejects a stale refinement and preserves quota when no candidates match", async () => {
    const viewer = { id: "viewer" } as Parameters<typeof askPlotlist>[0];
    await expect(askPlotlist(viewer, { refinement: "funnier", sessionId: "expired" }))
      .rejects.toMatchObject({ code: "ask_session_expired" });
    process.env.GEMINI_API_KEY = "test";
    neighbors = 0;
    const vector = Array(EMBEDDING_DIMENSIONS).fill(0);
    vector[0] = 1;
    jest.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true, json: async () => ({ embeddings: [{ values: vector }] }),
    } as Response);
    await expect(askPlotlist(viewer, { chips: { time: "quick" } })).resolves.toMatchObject({
      picks: [], sessionId: "", remaining: 3,
    });
  });

  it("reuses parsed constraints and the actual first pick in a signed Ask refinement", async () => {
    process.env.GEMINI_API_KEY = "test";
    const vector = Array(EMBEDDING_DIMENSIONS).fill(0);
    vector[1] = 1;
    const seed = Array(EMBEDDING_DIMENSIONS).fill(0);
    seed[0] = 1;
    let captured: number[] = [];
    initVectorizeIndex({
      async getByIds(ids) { return ids.map((id) => ({ id, values: seed })); },
      async query(values) {
        captured = Array.from(values);
        return { matches: ["s1", "s2", "s3", "s4"].map((id) => ({ id, score: 0.55 })) };
      },
      async upsert() {},
      async deleteByIds() {},
    });
    cache(3, { episode_run_time: [65] });
    cache(4, { episode_run_time: [20] });
    const fetch = jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({ ok: true, json: async () => ({ embeddings: [{ values: vector }] }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"picks":[{"showId":"s4","reason":"Short and cozy"}]}' }] } }],
      }) } as Response);
    const result = await askPlotlist({ id: "viewer", proUntil: Date.now() + 60000 } as Parameters<typeof askPlotlist>[0], {
      text: "mysteries", refinement: "more_like_1", excludeShowIds: ["s1", "s2"],
      priorConstraints: { semanticQuery: "cozy mysteries", maxEpisodeMinutes: 25 },
      sessionId: createAskSessionToken("viewer"),
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1]?.body).toContain("cozy mysteries, more shows like The Café");
    expect(captured[0]).toBeGreaterThan(captured[1]);
    expect(result.constraints).toMatchObject({ maxEpisodeMinutes: 25, similarToShowId: "s1" });
    expect(result.picks).toEqual([expect.objectContaining({ showId: "s4", reason: "Short and cozy", runtime: 20, genres: ["Drama"] })]);
  });

  it("seeds a private list with the displayed picks in order without a second ANN query", async () => {
    process.env.GEMINI_API_KEY = "test";
    const vector = Array(EMBEDDING_DIMENSIONS).fill(0);
    vector[0] = 1;
    jest.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true, json: async () => ({ embeddings: [{ values: vector }] }),
    } as Response);
    const viewer = { id: "viewer", proUntil: Date.now() + 60000 } as Parameters<typeof createVibeList>[0];
    const created = await createVibeList(viewer, {
      query: "A quiet comedy", constraints: { semanticQuery: "A quiet comedy" }, pickIds: ["s4", "s2", "s4", "s8"],
    });
    expect(created.added).toBe(3);
    expect(annCalls).toBe(0);
    expect(sqlite.prepare("select is_public from lists where id=?").all(created.listId)[0].is_public).toBe(0);
    expect(sqlite.prepare("select show_id from list_items where list_id=? order by position").all(created.listId)
      .map(row => row.show_id)).toEqual(["s4", "s2", "s8"]);
  });

  it("respects saved-list removals before ranking and skips the index for a full list", async () => {
    sqlite.exec(`
      insert into lists (id,owner_id,title,is_public,created_at,updated_at,vibe_query,vibe_constraints,vibe_vector,vibe_excluded_show_ids)
        values ('list','viewer','Favorites',0,0,0,'example','{"semanticQuery":"example"}','[1,0,0]','["s0","s1"]')
    `);
    const insert = sqlite.prepare("insert into list_items (id,list_id,show_id,position,added_at) values (?,'list',?,?,0)");
    for (let i = 2; i <= 60; i++) insert.run("li" + i, "s" + (i === 48 ? 61 : i), i);
    const now = Date.now();
    expect(await runVibeListRefreshTick(now)).toMatchObject({ added: 1 });
    expect(sqlite.prepare("select show_id from list_items order by position desc limit 1").all()[0].show_id).toBe("s48");
    expect(await runVibeListRefreshTick(now + 86400000)).toMatchObject({ added: 0 });
    expect(annCalls).toBe(1);
  });

  it("returns only verified overlap with each ranked neighbor, without another vector search", async () => {
    sqlite.exec(`
      update shows set genre_ids='[18,35]' where id in ('s0','s2');
      insert into show_facets values
        ('a','s0','dark-comedy',0.97,1,0), ('b','s0','french-series',0.99,2,0),
        ('c','s1','french-series',0.99,1,0), ('d','s2','dark-comedy',0.97,1,0),
        ('e','s2','slow-burn',0.91,2,0);
    `);
    const result = await actionHandlers["embeddings:getSimilarShows"]({
      req, args: { showId: "s0", limit: 10 },
    }) as { showId: string; sharedFacetKeys: string[] }[];
    expect(result[0]).toMatchObject({ showId: "s2", sharedFacetKeys: ["dark-comedy"] });
    expect(result.find((item) => item.showId === "s1")?.sharedFacetKeys).toEqual(["french-series"]);
    expect(result.find((item) => item.showId === "s3")?.sharedFacetKeys).toEqual([]);
    expect(annCalls).toBe(1);
  });

  it("distinguishes a comedy from a documentary about comedy across details, browse and previews", async () => {
    sqlite.exec(`
      update shows set genre_ids='[99]', poster_url='documentary' where id='s1';
      update shows set genre_ids='[35]', poster_url='comedy' where id='s2';
      insert into show_facets values
        ('a','s1','dark-comedy',0.99,1,0), ('b','s2','dark-comedy',0.94,1,0),
        ('c','s1','docuseries',0.98,2,0), ('d','s3','dark-comedy',0.98,1,0);
    `);
    const page = await actionHandlers["embeddings:getFacetShows"]({
      req, args: { facetKey: "dark-comedy", limit: 3 },
    }) as { items: { _id: string }[] };
    expect(page.items.map((item) => item._id)).toEqual(["s2", "s3"]);
    const previews = await actionHandlers["embeddings:getFacetPreviews"]({
      req, args: { facetKeys: ["dark-comedy"] },
    });
    expect(previews).toEqual([{ key: "dark-comedy", posters: ["comedy", "p"] }]);
    const details = await queryHandlers["embeddings:getShowFacets"]({ req, args: { showId: "s1" } });
    expect(details).toEqual([{ key: "docuseries", score: 0.98 }]);
  });

  it("suppresses bare duplicate records while retaining remakes, foreign editions and real namesakes", async () => {
    sqlite.exec(`
      update shows set title='The Office', search_text='the office', original_language='en', origin_countries='["US"]'
        where id in ('s0','s1','s2','s3','s4');
      update shows set tmdb_vote_count=0, genre_ids='[]' where id in ('s1','s2','s3');
      update shows set year=2001 where id='s2';
      update shows set origin_countries='["GB"]' where id='s3';
    `);
    neighbors = 5;
    const similar = await actionHandlers["embeddings:getSimilarShows"]({
      req, args: { showId: "s0", limit: 3 },
    }) as { showId: string }[];
    expect(similar.map((row) => row.showId).sort()).toEqual(["s2", "s3", "s4"]);
    const search = await actionHandlers["shows:searchCatalog"]({
      req, args: { text: "The Office", limit: 4 },
    }) as { showId: string }[];
    expect(search.map((row) => row.showId).sort()).toEqual(["s0", "s2", "s3", "s4"]);
    const vibe = await discoverShows({ vector: [1, 0, 0], constraints: { semanticQuery: "workplace comedy" }, limit: 5 });
    expect(vibe.ranked.map((row) => row.showId).sort()).toEqual(["s0", "s2", "s3", "s4"]);
  });

  it("keeps sparse neighbors and supplements them without repeating the source or the same external id", async () => {
    neighbors = 2;
    cache(0, { recommendations: { results: [0, 1, 2, 2, 3].map((id) => ({ id, poster_path: "/p" })) } });
    const result = await actionHandlers["embeddings:getSimilarShows"]({ req, args: { showId: "s0", limit: 3 } });
    expect(result).toEqual(["1", "2", "3"].map((externalId) => expect.objectContaining({ externalId })));
  });

  it("compares a warm shortlist in one extra read, ignoring stale, incompatible and corrupt profiles", async () => {
    sqlite.exec(`insert into users (id,username,created_at,favorite_show_ids) values ('viewer','viewer',1,'["s1"]')`);
    await getTasteProfile("viewer");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const insert = sqlite.prepare(`insert into user_taste_profiles
      (id,user_id,embedding_version,signal_fingerprint,profile_vector,positive_seeds,negative_show_ids,top_facets,updated_at,created_at)
      values (?,?,?,'fp',?,'[]','[]','[]',?,0)`);
    const now = Date.now();
    const valid = Array.from({ length: 12 }, (_, i) => "user" + i);
    for (const id of valid) insert.run(id, id, EMBEDDING_VERSION, "[1,0,0]", now);
    insert.run("old", "old", EMBEDDING_VERSION, "[1,0,0]", now - 86400001);
    insert.run("other", "other", "v1", "[1,0,0]", now);
    insert.run("bad", "bad", EMBEDDING_VERSION, "[0,0,0]", now);
    stats.statements = stats.reads = 0;
    await getTasteProfile("viewer");
    const viewerReads = stats.statements;
    stats.statements = 0;
    const ranked = await computeTasteMatchPercentsForViewer("viewer", [...valid, "old", "other", "bad", "viewer"], 0);
    expect(new Set(ranked.keys())).toEqual(new Set(valid));
    expect(stats.statements).toBe(viewerReads + 1);
    expect(stats.reads).toBe(0);
  });

  it("returns the same empty response before loading vectors for hidden, private, missing or blocked profiles", async () => {
    sqlite.exec(`
      insert into users (id, username, created_at, is_private, favorite_show_ids, profile_visibility) values
        ('private','one',1,1,'["s1"]','{}'), ('blocked','two',1,0,'["s1"]','{}'),
        ('hidden','three',1,0,'["s1"]','{"watchlist":"private"}');
      insert into blocks (id,blocker_id,blocked_id,created_at) values ('b','blocked','viewer',1);
    `);
    for (const userId of ["missing", "private", "hidden", "blocked"]) {
      const result = await actionHandlers["embeddings:getProfileTasteExperience"]({ req, args: { userId } });
      expect(result).toEqual({ topGenres: [], favoriteShows: [], tasteSummary: null, tasteMatch: null });
    }
    expect(stats.reads).toBe(0);
  });
});
