// Colo-local response cache for RPCs whose results are identical for every
// user. These were previously recomputed from D1 (or TMDB) on every request —
// the worker had no caching layer at all. Keys are synthetic GET requests
// (the Cache API ignores non-GET), scoped to a private hostname so they can
// never collide with real routes.

type RpcCacheKind = "query" | "action";

// Bump when a cached handler's response shape changes so stale shapes can't
// outlive a deploy beyond their TTL.
// v2: extendedDetails projected to the client field set (2026-08-02).
// v3: home catalog + trending lists deepened and projected to the slim rail
//     shape (lib/plotlist/homeRailPayload.ts).
// v4: new Home and semantic ranking, lighter show projections. Do not
// serve the previous rank order to clients after the release.
// v5: suppress duplicate catalog records in discovery and search.
const CACHE_EPOCH = "v5";

const CACHEABLE_RPCS: Record<RpcCacheKind, Record<string, number>> = {
  query: {
    "trending:shows": 300,
    "trending:mostReviewed": 300,
    "reviews:getShowStats": 120,
    "reviews:getEpisodeStats": 120,
    "shows:get": 300,
    "embeddings:getShowFacets": 3600,
    // Catalog search reads only the FTS index / shows table; the D1 search
    // cache behind the remote fallback lives 24h, so a short colo TTL is safe.
    "shows:search": 300,
    "users:getShowsById": 300,
    // Likers of a review/comment: no viewer input, changes rarely enough that
    // a minute of staleness on the "liked by" sheet is invisible.
    "likes:listForTarget": 60,
  },
  action: {
    "shows:getHomeCatalog": 300,
    "shows:getSearchDiscover": 300,
    "shows:getTmdbList": 300,
    "shows:getExtendedDetails": 600,
    "shows:getSeasonDetails": 600,
    "shows:getImdbRatings": 3600,
    "people:getDetails": 600,
    "shows:searchCatalog": 300,
    // Recs v2 browse surfaces: pure functions of the catalog + facet tables
    // (or a query embedding), never of the caller. Vector queries and the
    // Gemini embed behind vibe search are the expensive part, so these hold
    // longer than the D1-only entries above.
    "embeddings:getSimilarShows": 600,
    "embeddings:getSmartLists": 600,
    "embeddings:searchByVibe": 600,
    "embeddings:getFacetBrowse": 3600,
    "embeddings:getFacetPreviews": 3600,
    "embeddings:getFacetShows": 600,
    "embeddings:getShowTasteSocialProof": 3600,
  },
};

export function getRpcEdgeCacheTtl(kind: RpcCacheKind, name: string) {
  return CACHEABLE_RPCS[kind][name] ?? null;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(",")}}`;
}

function getDefaultCache(): {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
} | null {
  return (globalThis as { caches?: { default?: any } }).caches?.default ?? null;
}

function cacheKeyRequest(kind: RpcCacheKind, name: string, args: unknown) {
  const encodedArgs = encodeURIComponent(stableStringify(args ?? {}));
  return new Request(
    `https://rpc-cache.plotlist.internal/${CACHE_EPOCH}/${kind}/${encodeURIComponent(name)}?args=${encodedArgs}`,
    { method: "GET" },
  );
}

export async function readRpcEdgeCache(
  kind: RpcCacheKind,
  name: string,
  args: unknown,
): Promise<{ result: unknown } | null> {
  const cache = getDefaultCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(cacheKeyRequest(kind, name, args));
    if (!hit) return null;
    return { result: await hit.json() };
  } catch {
    return null;
  }
}

export async function writeRpcEdgeCache(
  kind: RpcCacheKind,
  name: string,
  args: unknown,
  result: unknown,
  ttlSeconds: number,
) {
  const cache = getDefaultCache();
  if (!cache) return;
  // Serve any available rails on a partial upstream failure, but let
  // the next request try the missing categories again.
  if (name === "shows:getSearchDiscover") {
    const sections = (args as { sections?: unknown[] })?.sections;
    if (!Array.isArray(sections) || Object.keys(result ?? {}).length !== sections.length) return;
  }
  try {
    await cache.put(
      cacheKeyRequest(kind, name, args),
      new Response(JSON.stringify(result ?? null), {
        headers: {
          "content-type": "application/json",
          "cache-control": `public, max-age=${ttlSeconds}`,
        },
      }),
    );
  } catch {
    // Cache writes are best-effort; the response already has the data.
  }
}
