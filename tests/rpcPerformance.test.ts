import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { IncomingMessage } from "node:http";

import { clientRateLimitKey, getClientIp } from "../api/_lib/rate-limit";
import { runWithBackgroundScope } from "../api/_lib/background";
import { initVectorizeIndex } from "../worker/vectorize";
import { initDb } from "../api/_lib/db";
import { readSeasonRuntimes } from "../api/_lib/season-cache";
import { getWatchInsightsForUser } from "../api/_lib/watch-insights";
import { actionHandlers, mutationHandlers, queryHandlers } from "../api/_lib/rpc";
import { getRpcEdgeCacheTtl, writeRpcEdgeCache } from "../api/_lib/edge-cache";
import { FACET_DEFS } from "../lib/plotlist/facets";
import { getSearchDiscoverFetchPlan, SEARCH_DISCOVER_SECTIONS } from "../lib/searchDiscover";
import {
  createD1Binding,
  createMigratedSqlite,
  sqliteAvailable,
  type SqliteDatabase,
} from "./fixtures/sqliteD1";

jest.mock("../api/_lib/request-auth", () => ({
  getOptionalAuthUser: async () => ({ id: "viewer" }),
  getOptionalAuthUserId: async () => "viewer",
  requireAuthUserId: async () => "viewer",
  requireAuthUser: async () => ({ id: "viewer", favoriteShowIds: [] }),
}));

const describeSqlite = sqliteAvailable ? describe : describe.skip;
const req = { headers: {} } as IncomingMessage;
let sqlite: SqliteDatabase;
let stats: { statements: number };

function addShow(id: number) {
  sqlite.prepare(
    "insert into shows (id,external_source,external_id,title,search_text,created_at,updated_at,genre_ids,tmdb_popularity) values (?,'tmdb',?,?,?,0,0,'[18]',?)",
  ).run(`s${id}`, String(id), `Test Show ${id}`, `test show ${id}`, id);
}

function cacheList(category: string, limit: number, page = 1,
  items: { title: string; overview: string; releaseDate?: string }[] = [{ title: category, overview: "description" }],
) {
  const isProvider = ["netflix", "apple_tv", "max", "disney_plus", "hulu", "peacock", "prime_video", "paramount_plus", "mgm_plus"].includes(category);
  const key = `${isProvider && page === 1 ? "v7" : "v6"}:${category}:${page}:${limit}`;
  sqlite.prepare(
    "insert into tmdb_list_cache (id,category,results,fetched_at,expires_at) values (?,?,?,0,?)",
  ).run(key, key, JSON.stringify(items), Date.now() + 60000);
}

describeSqlite("RPC read budgets", () => {
  beforeEach(() => {
    sqlite = createMigratedSqlite();
    stats = { statements: 0 };
    initDb(createD1Binding(sqlite, stats));
  });

  it("loads the viewer's show review even with newer episode reviews", async () => {
    addShow(1);
    sqlite.exec(`
      insert into reviews (id,author_id,show_id,rating,review_text,spoiler,season_number,episode_number,created_at) values
        ('other','another','s1',4,'not mine',0,null,null,12),
        ('episode','viewer','s1',3,'episode',0,1,1,11),
        ('mine','viewer','s1',4.5,'my review',1,null,null,10);
    `);
    const own = await queryHandlers["reviews:getMyShowReview"]({ req, args: { showId: "s1", userId: "another" } });
    expect(own).toEqual({ rating: 4.5, reviewText: "my review", spoiler: true });
    expect(stats.statements).toBe(1);
    expect(await queryHandlers["reviews:getMyShowReview"]({ req, args: { showId: "s2" } })).toBeNull();
  });

  it("refuses an unwatched recap boundary even if another viewer has watched it", async () => {
    addShow(1);
    sqlite.exec("insert into episode_progress values ('one','viewer','s1',1,1,1234),('two','another','s1',1,2,5678)");
    const env = jest.spyOn(require("../api/_lib/env"), "getServerEnv")
      .mockReturnValue({ CONTACT_HASH_SECRET: "test" });
    try {
      await expect(actionHandlers["catchup:getBrief"]({
        req, args: { showId: "s1", seasonNumber: 1, episodeNumber: 2 },
      })).rejects.toMatchObject({ code: "catchup_not_watched" });
    } finally {
      env.mockRestore();
    }
  });

  it("loads forty category previews in one statement with the same ordering as the category page", async () => {
    const keys = FACET_DEFS.slice(0, 40).map(({ key }) => key);
    const insert = sqlite.prepare("insert into show_facets values (?,?,?,?,1,0)");
    for (let i = 1; i <= 24; i++) {
      addShow(i);
      if (i !== 1) sqlite.prepare("update shows set poster_url = ? where id = ?").run("p" + i, "s" + i);
      for (const key of keys.slice(1)) {
        insert.run(key + "." + i, "s" + i, key, 1 - Math.floor(i / 3) / 100);
      }
    }
    const preview = (facetKeys: string[]) => actionHandlers["embeddings:getFacetPreviews"]({
      req, args: { facetKeys },
    }) as Promise<Array<{ key: string; posters: string[] }>>;
    // node:sqlite accepts far more compound terms than production D1.
    initDb(createD1Binding(sqlite, stats, (sql, rows) => {
      expect(sql.match(/\bunion\b/gi)?.length ?? 0).toBeLessThan(5);
      expect(rows.length).toBeLessThanOrEqual(keys.length * 15);
    }));
    const results = await preview(keys);
    expect(stats.statements).toBe(1);
    initDb(createD1Binding(sqlite, stats));
    expect(results.map((row) => row.key)).toEqual(keys);
    expect(results[0].posters).toEqual([]);
    const page: any = await actionHandlers["embeddings:getFacetShows"]({
      req, args: { facetKey: keys[1], limit: 3 },
    });
    // Compact candidate read, then details and facets only for the shortlist.
    expect(stats.statements).toBe(4);
    expect(page.items[0].facetKeys.length).toBe(7);
    expect(page.items[0].facetKeys).not.toContain(keys[1]);
    expect(page.items[0].show._id).toEqual(page.items[0]._id);
    const expected = page.items.slice(0, 3).map((item: any) => item.show.posterUrl);
    expect(expected).toHaveLength(3);
    for (const row of results.slice(1)) expect(row.posters).toEqual(expected);
    expect(await preview([keys[1], "invalid", keys[1], keys[0]])).toEqual([results[1], results[0]]);
    expect(await preview(["invalid"])).toEqual([]);
  });

  it("resolves a long series from one indexed position, even with gaps or backdated watches", async () => {
    addShow(1);
    const seasons = Array.from({ length: 40 }, (_, index) => ({
      ...(index % 2 === 0
        ? { seasonNumber: index + 1, episodeCount: 25, airDate: "2001-01-01" }
        : { season_number: index + 1, episode_count: 25, air_date: "2001-01-01" }),
      overview: "x".repeat(2000),
    }));
    sqlite.prepare(`insert into tmdb_details_cache
      (id, external_source, external_id, payload, fetched_at, expires_at)
      values ('details', 'tmdb', '1', ?, 0, ?)`).run(JSON.stringify({
      status: "Ended", seasons, lastEpisodeToAir: { seasonNumber: 40, episodeNumber: 25 },
    }), Date.now() + 60000);
    const insert = sqlite.prepare("insert into episode_progress values (?, 'viewer', 's1', ?, ?, ?)");
    for (let n = 0; n < 999; n++) {
      insert.run(String(n), Math.floor(n / 25) + 1, (n % 25) + 1, 1000 - n);
    }
    sqlite.exec("insert into episode_progress values ('other', 'friend', 's1', 40, 25, 0)");
    let rows = 0;
    let bytes = 0;
    initDb(createD1Binding(sqlite, stats, (_, results) => {
      rows += results.length;
      bytes += Buffer.byteLength(JSON.stringify(results));
    }));
    const toggle = async (seasonNumber: number, episodeNumber: number) => {
      rows = 0;
      bytes = 0;
      await mutationHandlers["episodeProgress:toggleEpisode"]({
        req, args: { showId: "s1", seasonNumber, episodeNumber, createLog: false },
      });
      expect(rows).toBeLessThanOrEqual(4);
      expect(bytes).toBeLessThan(5000);
      return sqlite.prepare("select status from watch_states where user_id = 'viewer'").all()[0]?.status;
    };
    expect(await toggle(40, 25)).toBe("finished");
    expect(await toggle(12, 12)).toBe("finished");
    expect(await toggle(40, 25)).toBe("watching");
    sqlite.exec("update watch_states set status = 'paused'");
    expect(await toggle(1, 1)).toBe("paused");
  });

  it.each(["pause", "drop", "remove"])("respects a concurrent %s after reading progress", async (choice) => {
    addShow(1);
    sqlite.exec(`insert into watch_states (id, user_id, show_id, status, updated_at)
      values ('state', 'viewer', 's1', 'watchlist', 1)`);
    let changed = false;
    initDb(createD1Binding(sqlite, stats, (sql) => {
      if (changed || !sql.includes('from "watch_states"')) return;
      changed = true;
      if (choice === "remove") sqlite.exec("delete from watch_states");
      else sqlite.prepare("update watch_states set status = ?, updated_at = 2")
        .run(choice === "pause" ? "paused" : "dropped");
    }));
    await mutationHandlers["episodeProgress:toggleEpisode"]({
      req, args: { showId: "s1", seasonNumber: 1, episodeNumber: 1, createLog: false },
    });
    expect(changed).toBe(true);
    const rows = sqlite.prepare("select status from watch_states").all();
    expect(rows).toEqual(choice === "remove" ? [] : [{ status: choice === "pause" ? "paused" : "dropped" }]);
  });

  it("resolves IMDb IDs without loading seasons and honors the negative cache", async () => {
    addShow(1);
    addShow(2);
    const expires = Date.now() + 60000;
    sqlite.exec("update shows set imdb_id = '' where id = 's2'");
    const cache = sqlite.prepare("insert into tmdb_details_cache values (?, ?, '1', ?, 0, ?)");
    for (const [source, imdbId] of [["tmdb-person", "tt999"], ["tmdb", "tt123"]]) {
      cache.run(source, source, JSON.stringify({
        external_ids: { imdb_id: imdbId }, seasons: [{ overview: "x".repeat(50000) }],
      }), expires);
    }
    sqlite.prepare("insert into imdb_ratings_cache values ('rating', 'tt123', -1, ?, 0, ?)")
      .run(JSON.stringify({ rating: 8.6 }), expires);
    let bytes = 0;
    initDb(createD1Binding(sqlite, stats, (_, rows) => { bytes += Buffer.byteLength(JSON.stringify(rows)); }));
    const original = process.env.OMDB_API_KEY;
    const fetch = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected network request"));
    try {
      process.env.OMDB_API_KEY = "test";
      const rating = (showId: string) => actionHandlers["shows:getImdbRatings"]({ req, args: { showId } });
      await expect(rating("s1")).resolves.toMatchObject({ imdbId: "tt123", show: { rating: 8.6 } });
      await expect(rating("s2")).resolves.toBeNull();
      await expect(rating("missing")).resolves.toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      expect(bytes).toBeLessThan(500);
    } finally {
      fetch.mockRestore();
      if (original === undefined) delete process.env.OMDB_API_KEY;
      else process.env.OMDB_API_KEY = original;
    }
  });

  it("computes raw averages, rounded histograms and empty summaries without mixing episode ratings", async () => {
    const add = sqlite.prepare(`insert into reviews (id,author_id,show_id,season_number,episode_number,rating,spoiler,created_at)
      values (?,?,'s1',?,?,?,0,0)`);
    const ratings = [0.5, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
    for (let i = 0; i < 900; i++) add.run(String(i), String(i), 1, 3, ratings[i % ratings.length]);
    add.run("show", "author", null, null, 4.5);
    add.run("other", "author", 1, 4, 2);
    const episode = (episodeNumber: number) => queryHandlers["reviews:getEpisodeStats"]({
      req, args: { showId: "s1", seasonNumber: 1, episodeNumber },
    });
    await expect(episode(3)).resolves.toEqual({
      count: 900, reviewCount: 900, averageRating: ratings.reduce((a, b) => a + b) / 9,
      histogram: [100, 200, 200, 200, 200],
    });
    await expect(episode(2)).resolves.toEqual({
      count: 0, reviewCount: 0, averageRating: null, histogram: [0, 0, 0, 0, 0],
    });
    await expect(queryHandlers["reviews:getShowStats"]({ req, args: { showId: "s1" } })).resolves.toEqual({
      count: 1, reviewCount: 1, averageRating: 4.5, histogram: [0, 0, 0, 0, 1],
    });
    expect(stats.statements).toBe(3);
  });

  it("pages followed episode reviewers first and removes blocks in both directions before slicing", async () => {
    addShow(1);
    const add = sqlite.prepare(`insert into reviews (id,author_id,show_id,season_number,episode_number,rating,spoiler,created_at)
      values (?,?,'s1',1,1,4,0,?)`);
    for (let i = 0; i < 200; i++) add.run(`r${i}`, `u${i}`, i);
    sqlite.exec(`insert into follows values ('f1','viewer','u0',0), ('f2','viewer','u1',0);
      insert into blocks values ('a','viewer','u199',0),('b','u198','viewer',0);`);
    const page = (cursor: string) => queryHandlers["reviews:listForEpisodeDetailed"]({
      req: { headers: {} } as IncomingMessage,
      args: { showId: "s1", seasonNumber: 1, episodeNumber: 1, paginationOpts: { numItems: 3, cursor } },
    }) as Promise<any>;
    const first = await page("0");
    expect(first.page.map((r: any) => r.review.authorId)).toEqual(["u1", "u0", "u197"]);
    expect(first.isDone).toBe(false);
    const second = await page(first.continueCursor);
    expect(second.page.map((r: any) => r.review.authorId)).toEqual(["u196", "u195", "u194"]);
    expect((await page("195")).isDone).toBe(true);
    await expect(queryHandlers["reviews:getDetailed"]({ req, args: { reviewId: "r198" } })).resolves.toBeNull();
  });

  it("joins large follow lists in one read, counts all watchers and hydrates only the latest twelve", async () => {
    addShow(1);
    for (let i = 0; i <= 240; i++) {
      const id = `friend${i}`;
      sqlite.prepare("insert into users (id,username,email,created_at) values (?,?,?,0)")
        .run(id, id, `${id}@example.com`);
      // The most recent watcher isn't a followee. Most followees watched a different episode.
      if (i !== 240) sqlite.prepare("insert into follows values (?, 'viewer', ?, 0)").run(`f${i}`, id);
      sqlite.prepare("insert into episode_progress values (?, ?, 's1', 2, ?, ?)")
        .run(`p${i}`, id, i >= 225 ? 3 : 2, i);
    }
    sqlite.exec(`insert into reviews (id,author_id,show_id,rating,spoiler,season_number,episode_number,created_at)
      values ('r1','friend239','s1',4,0,2,3,1),('r2','friend239','s1',2,0,1,3,2)`);
    const read = (episodeNumber: number) => queryHandlers["shows:getEpisodeFriendWatchers"]({
      req, args: { showId: "s1", seasonNumber: 2, episodeNumber },
    }) as Promise<any>;
    const { watchers, totalCount } = await read(3);
    expect(stats.statements).toBe(1);
    expect(totalCount).toBe(15);
    expect(watchers).toHaveLength(12);
    expect(watchers[0]).toMatchObject({ user: { _id: "friend239" }, watchedAt: 239, rating: 4 });
    expect(watchers[0].user).not.toHaveProperty("email");
    expect(watchers[11]).toMatchObject({ user: { _id: "friend228" }, rating: null });
    await expect(read(4)).resolves.toEqual({ watchers: [], totalCount: 0 });
  });

  it("reads only a page of full show documents for each library order", async () => {
    for (let id = 1; id <= 240; id++) {
      addShow(id);
      sqlite.prepare("insert into watch_states values (?, 'viewer', ?, 'watchlist', ?)")
        .run(`w${id}`, `s${id}`, id);
    }
    sqlite.exec("update shows set year = 2000 + (tmdb_popularity % 20), overview = 'synopsis'");
    for (const sortBy of ["date", "title", "year"]) {
      const results: any[] = [];
      for (const cursor of [null, "40"]) {
        stats.statements = 0;
        const { page, continueCursor, isDone } = await queryHandlers["watchStates:listForUserDetailed"]({
          req,
          args: { sortBy, paginationOpts: { cursor, numItems: 40 } },
        }) as any;
        results.push(...page);
        expect(isDone).toBe(false);
        expect(continueCursor).toBe(String(results.length));
        expect(page).toHaveLength(40);
        expect(stats.statements).toBe(2);
      }
      const all = Array.from({ length: 240 }, (_, i) => 240 - i);
      if (sortBy === "title") all.sort((a, b) => `test show ${a}`.localeCompare(`test show ${b}`));
      if (sortBy === "year") all.sort((a, b) => (b % 20) - (a % 20));
      expect(results.map((entry) => entry.show._id)).toEqual(all.slice(0, 80).map((id) => `s${id}`));
      expect(results.every((entry) => entry.state.showId === entry.show.id && entry.show.overview === "synopsis")).toBe(true);
    }
  });

  it("uses the viewer’s furthest episode for filters, including episodes watched out of order", async () => {
    for (const id of [1, 2, 3, 4]) {
      addShow(id);
      sqlite.prepare("insert into watch_states values (?, 'viewer', ?, ?, ?)")
        .run(`w${id}`, `s${id}`, id === 4 ? "paused" : "watching", id);
      const payload = {
        status: "Returning Series",
        seasons: [{ season_number: 1, episode_count: 80 }, { seasonNumber: 2, episodeCount: 10 }],
        lastEpisodeToAir: { seasonNumber: 2, episodeNumber: 6 },
      };
      sqlite.prepare("insert into tmdb_details_cache values (?, 'tmdb', ?, ?, 0, 1)")
        .run(`d${id}`, String(id), JSON.stringify(payload));
      sqlite.prepare("insert into episode_progress values (?, 'viewer', ?, 1, 79, 1000)").run(`a${id}`, `s${id}`);
      sqlite.prepare("insert into episode_progress values (?, 'viewer', ?, 2, ?, 500)")
        .run(`b${id}`, `s${id}`, id === 2 ? 5 : 6);
    }
    sqlite.exec("insert into episode_progress values ('other', 'someone', 's2', 2, 6, 2000)");
    const page = (status: string, cursor: string | null) =>
      queryHandlers["watchStates:listForUserDetailed"]({
        req,
        args: { status, paginationOpts: { cursor, numItems: 1 } },
      });
    await expect(page("caught_up", null)).resolves.toMatchObject({
      page: [{ state: { showId: "s3", status: "caught_up", updatedAt: 3 } }],
      continueCursor: "1", isDone: false,
    });
    await expect(page("caught_up", "1")).resolves.toMatchObject({
      page: [{ state: { showId: "s1" } }], continueCursor: "2", isDone: true,
    });
    await expect(page("watching", null)).resolves.toMatchObject({
      page: [{ state: { showId: "s2" } }], isDone: true,
    });
    await expect(queryHandlers["watchStates:getCounts"]({ req, args: {} })).resolves.toMatchObject({
      caughtUp: 2, watching: 1, paused: 1, total: 4,
    });
  });

  it("never applies a stale background correction after an explicit change", async () => {
    addShow(1);
    sqlite.exec(`
      insert into watch_states values ('w', 'viewer', 's1', 'watching', 1);
      insert into episode_progress values ('p', 'viewer', 's1', 1, 1, 1000);
      insert into tmdb_details_cache values ('d','tmdb','1','{"status":"Ended","seasons":[{"season_number":1,"episode_count":1}]}',0,1);
    `);
    const binding = createD1Binding(sqlite, stats);
    // Run the explicit write between the read batch and the deferred update.
    const batch = binding.batch;
    let batches = 0;
    binding.batch = async (statements) => {
      if (++batches === 2) sqlite.exec("update watch_states set status = 'dropped', updated_at = 2");
      return batch(statements);
    };
    initDb(binding);
    const tasks: Promise<unknown>[] = [];
    const result = await runWithBackgroundScope({ waitUntil: (task) => tasks.push(task) }, () =>
      queryHandlers["watchStates:getForShow"]({ req, args: { showId: "s1" } }),
    );
    await Promise.all(tasks);
    expect(result).toMatchObject({ status: "finished" });
    expect(sqlite.prepare("select status, updated_at from watch_states").all())
      .toEqual([{ status: "dropped", updated_at: 2 }]);
  });

  it("fetches the entire cached home plan in one query, preserving projections", async () => {
    for (const name of ["rising_now", "breakout_premieres", "critics_choice", "quick_picks", "trending_day", "trending_week"]) {
      cacheList(name, 30);
    }
    const airing = Array.from({ length: 30 }, (_, i) => ({
      title: `Airing ${i}`, releaseDate: "2026-12-09", overview: "omit this",
    }));
    cacheList("airing_today", 30, 1, airing);
    for (const name of ["netflix", "apple_tv", "max", "disney_plus", "hulu", "peacock", "prime_video", "paramount_plus", "mgm_plus"]) {
      cacheList(name, 18);
    }
    const result: any = await actionHandlers["shows:getHomeCatalog"]({ req, args: {} });
    expect(stats.statements).toBe(1);
    expect(result.diagnostics).toBeUndefined();
    expect(result.airingToday).toEqual(
      airing.slice(0, 20).map(({ title, releaseDate }) => ({ title, releaseDate })),
    );
    expect(result.providers.netflix).toEqual([{ title: "netflix" }]);
  });

  it("loads all discovery rails in two bounded waves with the correct rotating pages", async () => {
    const { primary, secondary } = getSearchDiscoverFetchPlan(SEARCH_DISCOVER_SECTIONS);
    for (const batch of [primary, secondary]) {
      const sections = batch.map(({ category, rotatePages }) => ({ category, page: rotatePages ?? 1 }));
      for (const section of sections) cacheList(section.category, 18, section.page);
      const response = await actionHandlers["shows:getSearchDiscover"]({ req, args: { sections } });
      expect(response).toEqual(Object.fromEntries(sections.map(({ category }) => [
        category, [{ title: category, overview: "description" }],
      ])));
    }
    expect(stats.statements).toBe(2);
    expect(getRpcEdgeCacheTtl("action", "shows:getSearchDiscover")).toBe(300);
    expect(getRpcEdgeCacheTtl("action", "embeddings:getPersonalizedRecommendations")).toBeNull();
    const section = { category: "netflix", page: 1 };
    for (const sections of [[section, section], [{ ...section, page: 50 }], [{ category: "unknown", page: 1 }]]) {
      await expect(actionHandlers["shows:getSearchDiscover"]({ req, args: { sections } })).rejects.toThrow();
    }
    expect(stats.statements).toBe(2);
  });

  it("caches confirmed navigation ids on refresh and preserves new-show ingest data", async () => {
    addShow(8);
    sqlite.prepare("insert into tmdb_details_cache values ('detail','tmdb','8',?,0,?)").run(
      JSON.stringify({ episode_run_time: [24], seasons: [{ season_number: 2, air_date: "2026-12-12" }] }),
      Date.now() + 60000,
    );
    const args = { sections: [{ category: "trending_day", page: 1 }] };
    const apiKey = process.env.TMDB_API_KEY;
    process.env.TMDB_API_KEY = "test";
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [8, 9].map((id) => ({
          id, name: `Test Show ${id}`, poster_path: "/test.jpg", overview: "description",
        })),
      }),
    } as Response);
    try {
      const writes: Promise<unknown>[] = [];
      const result: any = await runWithBackgroundScope(
        { waitUntil: (task) => writes.push(task) },
        () => actionHandlers["shows:getSearchDiscover"]({ req, args }),
      );
      await Promise.all(writes);
      expect(result.trending_day).toHaveLength(2);
      const known = result.trending_day.find((row: any) => row.externalId === "8");
      expect(known).toMatchObject({ showId: "s8", runtimeMinutes: 24, releaseDate: "2026-12-12", trendRank: 1 });
      expect(known.overview).toBeUndefined();
      const newShow = result.trending_day.find((row: any) => row.externalId === "9");
      expect(newShow.showId).toBeUndefined();
      expect(newShow.overview).toBe("description");
      expect(sqlite.prepare("select id from shows").all()).toHaveLength(2);
      stats.statements = 0;
      await expect(actionHandlers["shows:getSearchDiscover"]({ req, args })).resolves.toEqual(result);
      expect(stats.statements).toBe(1);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      fetch.mockRestore();
      if (apiKey === undefined) delete process.env.TMDB_API_KEY;
      else process.env.TMDB_API_KEY = apiKey;
    }
  });

  it("keeps good discovery rows when another category fails and leaves the partial batch uncached", async () => {
    const sections = [{ category: "trending_day", page: 1 }, { category: "netflix", page: 1 }];
    cacheList("trending_day", 18);
    const previousCaches = (globalThis as any).caches;
    const put = jest.fn();
    (globalThis as any).caches = { default: { put } };
    const fetch = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await actionHandlers["shows:getSearchDiscover"]({ req, args: { sections } });
      expect(result).toEqual({ trending_day: [{ title: "trending_day", overview: "description" }] });
      await writeRpcEdgeCache("action", "shows:getSearchDiscover", { sections }, result, 300);
      expect(put).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
      warn.mockRestore();
      (globalThis as any).caches = previousCaches;
    }
  });

  it("limits inference on cache misses using the trusted edge address", async () => {
    const client = { headers: { "cf-connecting-ip": "192.0.2.1", "x-forwarded-for": "192.0.2.2" } } as unknown as IncomingMessage;
    expect(getClientIp(client)).toBe("192.0.2.1");
    const env = jest.spyOn(require("../api/_lib/env"), "getServerEnv")
      .mockReturnValue({ CONTACT_HASH_SECRET: "test" });
    try {
      const key = clientRateLimitKey(client, "vibe-search");
      sqlite.prepare("insert into rate_limits values ('quota',?,30,?)").run(key, Date.now() + 60000);
      const request = { req: client, args: { query: "quiet drama" } };
      await expect(actionHandlers["embeddings:searchByVibe"](request)).rejects.toMatchObject({ status: 429 });
    } finally {
      env.mockRestore();
    }
  });

  it("rejects unsupported or expensive inputs before any database work", async () => {
    for (const args of [{ category: "unknown" }, { category: "constructor" }, { category: "max", page: 501 },
      { category: "max", limit: -1 }, { category: "max", page: 1.5 }]) {
      await expect(actionHandlers["shows:getTmdbList"]({ req, args })).rejects.toThrow();
    }
    await expect(actionHandlers["shows:searchCatalog"]({ req, args: { text: "a".repeat(301) } })).rejects.toThrow();
    await expect(actionHandlers["embeddings:getSimilarShows"]({ req, args: { showId: "s1", limit: -1 } })).rejects.toThrow();
    expect(stats.statements).toBe(0);
  });

  it("repairs a cached empty provider page without broadening provider, market or pagination", async () => {
    const apiKey = process.env.TMDB_API_KEY;
    process.env.TMDB_API_KEY = "test";
    sqlite.prepare("insert into tmdb_list_cache values ('test','v6:apple_tv:4:18','[]',0,?)").run(Date.now() + 600000);
    const fetch = jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({ ok: true, json: async () => ({ results: [] }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        results: [{ id: 8, name: "Test Show 8", poster_path: "/8.jpg" }],
      }) } as Response);
    try {
      const args = { category: "apple_tv", limit: 18, page: 4 };
      const writes: Promise<unknown>[] = [];
      const rows = await runWithBackgroundScope({ waitUntil: (task) => writes.push(task) },
        () => actionHandlers["shows:getTmdbList"]({ req, args }));
      await Promise.all(writes);
      expect(rows).toMatchObject([{ externalId: "8" }]);
      const [first, wider] = fetch.mock.calls.map(([url]) => new URL(String(url)).searchParams);
      expect(first.has("air_date.gte")).toBe(true);
      expect(wider.has("air_date.gte")).toBe(false);
      expect(wider.get("with_watch_providers")).toBeTruthy();
      expect(wider.get("with_watch_providers")).toEqual(first.get("with_watch_providers"));
      expect(wider.get("watch_region")).toBe("US");
      expect(wider.get("with_watch_monetization_types")).toBe("flatrate");
      expect(wider.get("page")).toBe("4");
      await expect(actionHandlers["shows:getTmdbList"]({ req, args })).resolves.toEqual(rows);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      fetch.mockRestore();
      if (apiKey === undefined) delete process.env.TMDB_API_KEY;
      else process.env.TMDB_API_KEY = apiKey;
    }
  });

  it("recovers recent debuts when a full provider page is entirely older series", async () => {
    const apiKey = process.env.TMDB_API_KEY;
    process.env.TMDB_API_KEY = "test";
    const show = (id: number, date: string) => ({
      id, first_air_date: date, name: `Show ${id}`, poster_path: "/sample.jpg", vote_average: 8, vote_count: 500,
    });
    const old = Array.from({ length: 20 }, (_, index) => show(index + 1, "2011-01-01"));
    const fetch = jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({ ok: true, json: async () => ({ results: old }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        results: [show(30, new Date().toISOString().slice(0, 10))],
      }) } as Response);
    try {
      const args = { category: "peacock", page: 1, limit: 18 };
      const writes: Promise<unknown>[] = [];
      const rows: any = await runWithBackgroundScope({ waitUntil: (task) => writes.push(task) },
        () => actionHandlers["shows:getTmdbList"]({ req, args }));
      await Promise.all(writes);
      expect(rows.slice(0, 5)).toContainEqual(expect.objectContaining({ externalId: "30" }));
      const [full, newSeries] = fetch.mock.calls.map(([url]) => new URL(String(url)).searchParams);
      expect(newSeries.get("first_air_date.gte")).toBeTruthy();
      expect(newSeries.get("with_watch_providers")).toEqual(full.get("with_watch_providers"));
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      fetch.mockRestore();
      if (apiKey === undefined) delete process.env.TMDB_API_KEY;
      else process.env.TMDB_API_KEY = apiKey;
    }
  });

  it("uses one query for a cached season and keeps runtime projections scoped to exact TV pairs", async () => {
    addShow(1);
    const insert = sqlite.prepare(
      "insert into tmdb_season_cache (id,external_source,external_id,season_number,payload,fetched_at,expires_at) values (?,?,?,?,?,0,?)",
    );
    for (const [source, season, minutes] of [
      ["tmdb", 1, 36], ["tmdb", 2, 40], ["tmdb-person", 1, 92],
    ] as const) {
      insert.run(`${source}-${season}`, source, "1", season, JSON.stringify({
        version: 2, seasonNumber: season, episodes: [
          { episodeNumber: 1, seasonNumber: season, name: "Pilot", runtime: minutes, guestStars: [{ name: "Test" }] },
          { episodeNumber: 2, seasonNumber: season, runtime: null },
        ],
      }), Date.now() + 60000);
    }
    await expect(actionHandlers["shows:getSeasonDetails"]({
      req, args: { showId: "s1", seasonNumber: 1 },
    })).resolves.toMatchObject({
      seasonNumber: 1,
      episodes: [{ runtime: 36, name: "Pilot", guestStars: [{ name: "Test" }] }, { episodeNumber: 2 }],
    });
    expect(stats.statements).toBe(1);
    const first = { externalId: "1", seasonNumber: 1 };
    const runtimes = await readSeasonRuntimes([first, first, { externalId: "2", seasonNumber: 2 }]);
    expect(runtimes).toEqual(new Map([["1:1", [{ episodeNumber: 1, runtime: 36 }]]]));
    expect(stats.statements).toBe(2);
  });

  it("keeps timestamps, episode IDs and runtime fallbacks identical on a stats cache hit", async () => {
    addShow(1);
    const now = Date.UTC(2026, 11, 12, 20);
    sqlite.exec(`
      insert into episode_progress values ('one','viewer','s1',1,1,${now - 1000});
      insert into episode_progress values ('two','viewer','s1',2,1,${now});
      insert into episode_progress values ('ignored','another','s1',1,2,${now});
      insert into tmdb_season_cache values ('s','tmdb','1',1,
        '{"episodes":[{"episodeNumber":1,"runtime":28},{"episodeNumber":2,"runtime":32}]}',0,1);
    `);
    const writes: Promise<unknown>[] = [];
    const cold = await runWithBackgroundScope({ waitUntil: (task) => writes.push(task) },
      () => getWatchInsightsForUser("viewer", -360, now));
    await Promise.all(writes);
    expect(cold.totals).toMatchObject({ episodes: 2, minutes: 58, exactRuntimeShare: 0.5 });
    expect(cold.recentEpisodes).toMatchObject([
      { id: "two", watchedAt: now, runtimeMinutes: 30 },
      { id: "one", watchedAt: now - 1000, runtimeMinutes: 28 },
    ]);
    stats.statements = 0;
    expect(await getWatchInsightsForUser("viewer", -360, now + 1000)).toEqual(cold);
    expect(stats.statements).toBe(4);
    sqlite.exec("update episode_progress set episode_number = 2 where id = 'one'");
    const corrected = await getWatchInsightsForUser("viewer", -360, now + 2000);
    expect(corrected.periods?.recent).toMatchObject({ minutes: 62, episodes: 2 });
  });

  it("hydrates ranked FTS hits in one statement and returns the navigation id", async () => {
    for (let i = 0; i < 12; i++) addShow(i);
    const args = { text: "test sho", limit: 8 };
    const hits: any = await actionHandlers["shows:searchCatalog"]({ req, args });
    expect(stats.statements).toBe(1);
    expect(hits.map((hit: any) => hit.showId)).toEqual(["s11", "s10", "s9", "s8", "s7", "s6", "s5", "s4"]);
    expect(hits[0]).toMatchObject({ genreIds: [18], externalId: "11" });
    const local: any = await queryHandlers["shows:search"]({ req, args });
    expect(local[0]._id).toBe(hits[0].showId);
    expect(stats.statements).toBe(2);
  });

  it("reads artwork and details in one query, including misses and person id collisions", async () => {
    addShow(1);
    const args = { showId: "s1" };
    const insert = sqlite.prepare(
      "insert into tmdb_details_cache (id,external_source,external_id,payload,fetched_at,expires_at) values (?,?,'1',?,0,?)",
    );
    insert.run("person", "tmdb-person", '{"poster_path":"/wrong.jpg"}', Date.now() + 60000);
    await expect(queryHandlers["shows:get"]({ req, args })).resolves.toMatchObject({ _id: "s1", extendedDetails: null });
    insert.run("show", "tmdb", '{"poster_path":"/show.jpg"}', Date.now() + 60000);
    const show: any = await queryHandlers["shows:get"]({ req, args });
    expect(show.posterUrl).toContain("/show.jpg");
    await expect(actionHandlers["shows:getExtendedDetails"]({ req, args })).resolves.toEqual(show.extendedDetails);
    await expect(queryHandlers["shows:get"]({ req, args: { showId: "absent" } })).resolves.toBeNull();
    expect(stats.statements).toBe(4);
  });

  it("reuses the vector history for a signed fallback and excludes seen aliases and future premieres", async () => {
    for (let i = 1; i <= 5; i++) addShow(i);
    const now = Date.now();
    const year = new Date(now).getUTCFullYear();
    sqlite.prepare("update shows set poster_url = 'p', year = ?, tmdb_popularity = 50").run(year);
    sqlite.exec("update shows set genre_ids = '[35]' where id in ('s1','s3')");
    sqlite.exec(`insert into users (id,username,favorite_show_ids,created_at)
      values ('viewer','viewer','["s1"]',0)`);
    sqlite.prepare("insert into watch_states values ('drop','viewer','s2','dropped',?)").run(now);
    for (const name of ["rising_now", "breakout_premieres", "critics_choice", "trending_day"]) {
      cacheList(name, 30);
    }
    const seenAndFuture = [1, 2, 5].map((id) => ({
      externalSource: "tmdb", externalId: String(id), title: "Alias " + id, year, posterUrl: "p",
      releaseDate: id === 5 ? new Date(now + 86400000).toISOString().slice(0, 10) : undefined,
    }));
    sqlite.prepare("update tmdb_list_cache set results = ?").run(JSON.stringify(seenAndFuture));
    initVectorizeIndex({
      async query() { return { matches: [] }; },
      async getByIds() { return []; },
      async upsert() {},
      async deleteByIds() {},
    });
    try {
      const result: any = await actionHandlers["embeddings:getPersonalizedRecommendations"]({
        req, args: { limit: 10, limitPerRail: 8, utcOffsetMinutes: 0 },
      });
      expect(result.forYou.map((item: any) => item.show._id)).toEqual(["s3", "s4"]);
      expect(result.rails).toEqual([]);
      // Four signal reads, profile, seed facets, genres, popular pool and lists.
      expect(stats.statements).toBe(9);
    } finally {
      initVectorizeIndex(null);
    }
  });

  it("ranks independent recent viewers ahead of binges, old spikes and future activity", async () => {
    for (let i = 1; i <= 5; i++) addShow(i);
    const log = sqlite.prepare("insert into watch_logs (id,user_id,show_id,watched_at) values (?,?,?,?)");
    const now = Date.now();
    for (let i = 0; i < 50; i++) log.run(`b${i}`, "binger", "s1", now);
    for (let i = 0; i < 4; i++) {
      log.run(`r${i}`, `person${i}`, "s2", now);
      log.run(`o${i}`, `person${i}`, "s3", now - 72 * 3_600_000);
      log.run(`f${i}`, `person${i}`, "s4", now + 86_400_000);
      sqlite.prepare("insert into watch_states values (?,?,'s5','dropped',?)").run(`d${i}`, `user${i}`, now);
    }
    const result: any = await queryHandlers["trending:shows"]({ req, args: { limit: 3 } });
    expect(result[0].show._id).toBe("s2");
    expect(result.find((item: any) => item.show._id === "s1").logCount).toBe(50);
    expect(result.map((item: any) => item.show._id).sort()).toEqual(["s1", "s2", "s3"]);
  });

  it("preserves distinct shows and tomorrow's drops during a same-day season dump", async () => {
    const today = "2026-12-13";
    for (let i = 1; i <= 3; i++) {
      addShow(i);
      sqlite.prepare("insert into watch_states values (?,'viewer',?,?,0)")
        .run(`w${i}`, `s${i}`, i === 2 ? "caught_up" : "watchlist");
    }
    const add = sqlite.prepare("insert into release_events values (?,?,?,?,1,?,'Title',0,0,0,0)");
    for (let i = 1; i <= 20; i++) add.run(`e${i}`, "s1", today, Date.parse(today), i);
    add.run("return", "s2", today, Date.parse(today), 1);
    add.run("tomorrow", "s3", "2026-12-14", Date.parse("2026-12-14"), 1);
    const result: any = await queryHandlers["releaseCalendar:getHomePreview"]({ req, args: { today } });
    expect(result.totalTonight).toBe(21);
    expect(result.tonightGroups[0].items[0].show._id).toBe("s2");
    expect(result.tonightGroups[0].items[1].episodeNumber).toBe(1);
    expect(result.upcomingGroups[1].items[0].show._id).toBe("s3");
  });

  it("only reads providers for airing shows, including stale tracked shows with no events in refresh", async () => {
    const today = "2026-12-13";
    for (let i = 0; i < 250; i++) {
      addShow(i);
      sqlite.prepare("insert into watch_states (id,user_id,show_id,status,updated_at) values (?,'viewer',?,'watching',0)")
        .run(`w${i}`, `s${i}`);
    }
    sqlite.prepare("insert into release_events values ('e','s249',?,?,1,1,'Pilot',1,0,0,0)")
      .run(today, Date.parse(today));
    sqlite.prepare("insert into tmdb_details_cache (id,external_source,external_id,payload,fetched_at,expires_at) values ('c','tmdb','249',?,0,0)")
      .run(JSON.stringify({ "watch/providers": { results: { US: { flatrate: [{ provider_id: 8, provider_name: "Netflix" }] } } } }));
    const preview: any = await queryHandlers["releaseCalendar:getHomePreview"]({ req, args: { today } });
    expect(stats.statements).toBeLessThanOrEqual(12);
    expect(preview.staleShowIds).toHaveLength(250);
    expect(preview.totalTonight).toBe(1);
    expect(preview.tonightGroups).toEqual(preview.upcomingGroups);
    expect(preview.tonightGroups[0].items[0].providers[0].key).toBe("netflix");
    const filtered: any = await queryHandlers["releaseCalendar:listForMe"]({
      req, args: { today, selectedProviders: ["hulu"] },
    });
    expect(filtered.groups).toEqual([]);
    expect(filtered.staleShowIds).toHaveLength(250);
  });
});
