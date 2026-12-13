import { describe, expect, it, jest } from "@jest/globals";

import { getRpcEdgeCacheTtl, readRpcEdgeCache, writeRpcEdgeCache } from "../api/_lib/edge-cache";

describe("edge cache allowlist", () => {
  it("caches the user-independent browse and search RPCs", () => {
    expect(getRpcEdgeCacheTtl("query", "shows:search")).toBe(300);
    expect(getRpcEdgeCacheTtl("query", "users:getShowsById")).toBe(300);
    expect(getRpcEdgeCacheTtl("action", "shows:searchCatalog")).toBe(300);
    expect(getRpcEdgeCacheTtl("action", "embeddings:getSimilarShows")).toBe(600);
    expect(getRpcEdgeCacheTtl("action", "embeddings:getSmartLists")).toBe(600);
    expect(getRpcEdgeCacheTtl("action", "embeddings:searchByVibe")).toBe(600);
    expect(getRpcEdgeCacheTtl("action", "embeddings:getFacetBrowse")).toBe(3600);
    expect(getRpcEdgeCacheTtl("action", "embeddings:getFacetPreviews")).toBe(3600);
    expect(getRpcEdgeCacheTtl("action", "embeddings:getFacetShows")).toBe(600);
    expect(getRpcEdgeCacheTtl("query", "constructor")).toBeNull();
  });

  it("bypasses pre-filter responses without invalidating Home and catalog search", async () => {
    const previous = (globalThis as any).caches;
    const match = async (key: Request) =>
      key.url.includes("/v6/") ? new Response("cached before discovery filters") : undefined;
    (globalThis as any).caches = { default: { match } };
    try {
      for (const name of ["getFacetShows", "getFacetPreviews", "getSimilarShows", "getSmartLists"]) {
        expect(await readRpcEdgeCache("action", "embeddings:" + name, {})).toBeNull();
      }
      expect(await readRpcEdgeCache("query", "embeddings:getShowFacets", {})).toBeNull();
      for (const name of ["shows:getHomeCatalog", "shows:searchCatalog"]) {
        expect(await readRpcEdgeCache("action", name, {})).toBe("cached before discovery filters");
      }
    } finally {
      (globalThis as any).caches = previous;
    }
  });

  it("reuses encoded responses without leaking raw queries or caching degraded results", async () => {
    const previous = (globalThis as any).caches;
    const entries = new Map<string, string>();
    const put = jest.fn(async (key: Request, value: Response) => {
      entries.set(key.url, await value.text());
    });
    const match = async (key: Request) => entries.has(key.url) ? new Response(entries.get(key.url)) : undefined;
    (globalThis as any).caches = { default: { put, match } };
    try {
      const name = "embeddings:searchByVibe";
      const result = [{ title: "Mystery" }];
      await writeRpcEdgeCache("action", name, { query: " quiet drama ", limit: 20 }, result, 600);
      expect([...entries.keys()]).toHaveLength(1);
      expect([...entries.keys()][0]).not.toContain("quiet");
      expect(await readRpcEdgeCache("action", name, { query: "quiet drama" })).toBe(JSON.stringify({ result }));
      expect(await readRpcEdgeCache("action", name, { query: "quiet drama", limit: 1 })).toBeNull();
      await writeRpcEdgeCache("action", "shows:getHomeCatalog", {}, { diagnostics: { staleCategories: ["max"] } }, 300);
      await writeRpcEdgeCache("action", "shows:getSearchDiscover", { sections: [{}] }, { max: [] }, 300);
      await writeRpcEdgeCache("action", name, {}, [], 600);
      expect(put).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as any).caches = previous;
    }
  });

  it("never caches viewer-dependent RPCs", () => {
    expect(getRpcEdgeCacheTtl("query", "likes:listForTarget")).toBeNull();
    expect(getRpcEdgeCacheTtl("action", "embeddings:getShowTasteSocialProof")).toBeNull();
    expect(getRpcEdgeCacheTtl("action", "embeddings:getListsFromSimilarTasteUsers")).toBeNull();
    expect(getRpcEdgeCacheTtl("action", "embeddings:getSimilarTasteUsers")).toBeNull();
    expect(getRpcEdgeCacheTtl("query", "comments:listForTarget")).toBeNull();
    expect(getRpcEdgeCacheTtl("query", "feed:list")).toBeNull();
  });
});
