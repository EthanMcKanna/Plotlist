import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { IncomingMessage } from "node:http";

import { runWithBackgroundScope } from "../api/_lib/background";
import { initDb } from "../api/_lib/db";
import { actionHandlers, queryHandlers } from "../api/_lib/rpc";
import { getRpcEdgeCacheTtl, writeRpcEdgeCache } from "../api/_lib/edge-cache";
import { getSearchDiscoverFetchPlan, SEARCH_DISCOVER_SECTIONS } from "../lib/searchDiscover";
import {
  createD1Binding,
  createMigratedSqlite,
  sqliteAvailable,
  type SqliteDatabase,
} from "./fixtures/sqliteD1";

jest.mock("../api/_lib/request-auth", () => ({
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

function cacheList(category: string, limit: number, page = 1) {
  const key = `v6:${category}:${page}:${limit}`;
  sqlite.prepare(
    "insert into tmdb_list_cache (id,category,results,fetched_at,expires_at) values (?,?,?,0,?)",
  ).run(key, key, JSON.stringify([{ title: category, overview: "description" }]), Date.now() + 60000);
}

describeSqlite("RPC read budgets", () => {
  beforeEach(() => {
    sqlite = createMigratedSqlite();
    stats = { statements: 0 };
    initDb(createD1Binding(sqlite, stats));
  });

  it("fetches the entire cached home plan in one query, preserving projections", async () => {
    for (const name of ["rising_now", "breakout_premieres", "critics_choice", "quick_picks", "trending_day", "trending_week"]) {
      cacheList(name, 30);
    }
    cacheList("airing_today", 20);
    for (const name of ["netflix", "apple_tv", "max", "disney_plus", "hulu", "peacock", "prime_video", "paramount_plus", "mgm_plus"]) {
      cacheList(name, 18);
    }
    const result: any = await actionHandlers["shows:getHomeCatalog"]({ req, args: {} });
    expect(stats.statements).toBe(1);
    expect(result.diagnostics).toBeUndefined();
    expect(result.airingToday).toEqual([{ title: "airing_today" }]);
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
      expect(known.showId).toBe("s8");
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
