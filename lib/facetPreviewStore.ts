// Session-lived cache of facet poster previews (embeddings:getFacetPreviews),
// shared by every surface that renders category artwork (GenreExplorer cards,
// the /explore tile grid) so a group fetched on one surface is instant on the
// other. Artwork behind a category barely changes day to day, so there is no
// invalidation — the cache lives until the JS context does.

import type { FacetDef } from "./plotlist/facets";

const facetPreviewCache = new Map<string, string[]>();
const empty: string[] = [];
const pending = new Set<string>();
const listeners = new Map<string, Set<() => void>>();
type Facet = Pick<FacetDef, "key">;
const BATCH_SIZE = 40;

export function subscribeFacetPosters(key: string, notify: () => void) {
  const subscribers = listeners.get(key) ?? new Set();
  subscribers.add(notify);
  listeners.set(key, subscribers);
  return () => {
    subscribers.delete(notify);
    if (subscribers.size === 0) listeners.delete(key);
  };
}

export function getCachedFacetPosters(facetKey: string): string[] {
  return facetPreviewCache.get(facetKey) ?? empty;
}

// A switch from a show to Explore can request an overlapping group. Reserve
// each missing key once, including across screens that mount in the same tick.
export function missingFacetPreviewKeys(facets: readonly Facet[], limit = BATCH_SIZE): string[] {
  return [...new Set(facets.map((facet) => facet.key))]
    .filter((key) => !facetPreviewCache.has(key) && !pending.has(key))
    .slice(0, limit);
}

export async function loadFacetPreviews(
  facets: readonly Facet[],
  fetchPosters: (keys: string[]) => Promise<unknown>,
) {
  const missing = missingFacetPreviewKeys(facets, facets.length);
  const batches: Promise<void>[] = [];
  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    // Stable order shares the public edge cache across different card orders.
    const keys = missing.slice(i, i + BATCH_SIZE).sort();
    batches.push(loadBatch(keys));
  }
  await Promise.all(batches);

  async function loadBatch(keys: string[]) {
    for (const key of keys) pending.add(key);
    try {
      storeFacetPreviews(await fetchPosters(keys), keys);
    } catch {
      // Keep the gradient fallback and retry on the next visit.
    } finally {
      for (const key of keys) pending.delete(key);
    }
  }
}

// Keys omitted from a successful response have no artwork. Failures are
// retryable. Notify only mounted cards whose own artwork arrived.
export function storeFacetPreviews(rows: unknown, requestedKeys: string[]): boolean {
  if (!Array.isArray(rows)) return false;
  const posters = new Map<string, string[]>();
  for (const row of rows) {
    if (typeof row?.key === "string" && Array.isArray(row.posters)) {
      posters.set(row.key, row.posters.filter((url: unknown) => typeof url === "string" && url.length > 0));
    }
  }
  let changed = false;
  for (const key of requestedKeys) {
    if (facetPreviewCache.has(key)) continue;
    facetPreviewCache.set(key, posters.get(key) ?? empty);
    changed = true;
    listeners.get(key)?.forEach((notify) => notify());
  }
  return changed;
}

// Test hook — the cache is module state.
export function clearFacetPreviewCacheForTests() {
  facetPreviewCache.clear();
  pending.clear();
}
