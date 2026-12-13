import { createHash } from "node:crypto";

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
// v6: cache the entire wire response under a digest of the RPC arguments.
const CACHE_EPOCH = "v6";

// These responses depend on the updated category ranking and shared
// interests. Keep the existing cache warm for unrelated RPCs.
const DISCOVERY_RPCS = new Set([
  "embeddings:getShowFacets",
  "embeddings:getSimilarShows",
  "embeddings:getSmartLists",
  "embeddings:getFacetPreviews",
  "embeddings:getFacetShows",
]);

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
  },
};

export function getRpcEdgeCacheTtl(kind: RpcCacheKind, name: string) {
  return Object.prototype.hasOwnProperty.call(CACHEABLE_RPCS[kind], name)
    ? CACHEABLE_RPCS[kind][name] : null;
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
  // Match the handler's trim and ignore irrelevant client metadata. Keep
  // invalid inputs distinct from valid ones, including invalid limits.
  let keyArgs = args ?? {};
  if (name === "shows:getHomeCatalog" || name === "embeddings:getFacetBrowse") {
    keyArgs = {};
  } else if (name === "embeddings:searchByVibe" && args && typeof args === "object") {
    const { query, limit } = args as { query?: unknown; limit?: unknown };
    if (typeof query === "string") keyArgs = { query: query.trim(), limit: limit === undefined ? 20 : limit };
  }
  const encodedArgs = createHash("sha256").update(stableStringify(keyArgs)).digest("hex");
  const epoch = DISCOVERY_RPCS.has(name) ? `${CACHE_EPOCH}-discovery2` : CACHE_EPOCH;
  return new Request(
    `https://rpc-cache.plotlist.internal/${epoch}/${kind}/${encodeURIComponent(name)}?args=${encodedArgs}`,
    { method: "GET" },
  );
}

export async function readRpcEdgeCache(
  kind: RpcCacheKind,
  name: string,
  args: unknown,
): Promise<string | null> {
  const cache = getDefaultCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(cacheKeyRequest(kind, name, args));
    if (!hit) return null;
    return await hit.text();
  } catch {
    return null;
  }
}

// Mark a degraded batch without adding internal metadata to the public wire format.
const degradedResults = new WeakSet<object>();
export function skipRpcEdgeCache<T extends object>(result: T): T {
  degradedResults.add(result);
  return result;
}

export async function writeRpcEdgeCache(
  kind: RpcCacheKind,
  name: string,
  args: unknown,
  result: unknown,
  ttlSeconds: number,
  encoded?: string,
) {
  const cache = getDefaultCache();
  if (!cache || result == null || degradedResults.has(result as object)) return;
  if (name === "shows:getHomeCatalog" && (result as { diagnostics?: unknown }).diagnostics) return;
  if (Array.isArray(result) && !result.length) return;
  // Serve any available rails on a partial upstream failure, but let
  // the next request try the missing categories again.
  if (name === "shows:getSearchDiscover") {
    const sections = (args as { sections?: unknown[] })?.sections;
    if (!Array.isArray(sections) || Object.keys(result).length !== sections.length ||
        Object.values(result).some((items) => !Array.isArray(items) || !items.length)) return;
  }
  try {
    await cache.put(
      cacheKeyRequest(kind, name, args),
      new Response(encoded ?? JSON.stringify({ result }), {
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
