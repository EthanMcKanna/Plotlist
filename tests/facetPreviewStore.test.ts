import { beforeEach, describe, expect, it } from "@jest/globals";

import {
  clearFacetPreviewCacheForTests,
  getCachedFacetPosters,
  missingFacetPreviewKeys,
  loadFacetPreviews,
  subscribeFacetPosters,
  storeFacetPreviews,
} from "../lib/facetPreviewStore";
import { FACET_DEFS } from "../lib/plotlist/facets";

const [first, second, third] = FACET_DEFS;

describe("facetPreviewStore", () => {
  beforeEach(() => {
    clearFacetPreviewCacheForTests();
  });

  it("reports every key missing on a cold cache and respects the batch cap", () => {
    expect(missingFacetPreviewKeys([first, second, third])).toEqual([
      first.key,
      second.key,
      third.key,
    ]);
    expect(missingFacetPreviewKeys(FACET_DEFS, 40)).toHaveLength(40);
  });

  it("coalesces overlapping requests, updates only interested cards and survives unmount", async () => {
    const batches: string[][] = [];
    const fetchPosters = async (keys: string[]) => {
      batches.push(keys);
      return keys.map((key) => ({ key, posters: [key] }));
    };
    const events: string[] = [];
    const leave = subscribeFacetPosters(first.key, () => events.push(first.key));
    const stay = subscribeFacetPosters(second.key, () => events.push(second.key));
    const original = loadFacetPreviews([first, second], fetchPosters);
    leave();
    await Promise.all([original, loadFacetPreviews([second, third], fetchPosters)]);
    await loadFacetPreviews([first, second], fetchPosters);
    expect(batches).toEqual([[first.key, second.key].sort(), [third.key]]);
    expect(events).toEqual([second.key]);
    expect(getCachedFacetPosters(first.key)).toEqual([first.key]);
    stay();
  });

  it("covers wide filters in bounded batches and retries only failed batches", async () => {
    const many = FACET_DEFS.slice(0, 83);
    const sizes: number[] = [];
    const fetchPosters = async (keys: string[]) => {
      sizes.push(keys.length);
      if (sizes.length === 2) throw new Error("offline");
      return [];
    };
    await loadFacetPreviews(many, fetchPosters);
    expect(sizes).toEqual([40, 40, 3]);
    expect(missingFacetPreviewKeys(many)).toEqual(many.slice(40, 80).map(({ key }) => key));
    await loadFacetPreviews(many, fetchPosters);
    expect(sizes).toEqual([40, 40, 3, 40]);
    expect(missingFacetPreviewKeys(many)).toEqual([]);
  });

  it("stores rows and stops reporting them missing", () => {
    const changed = storeFacetPreviews(
      [{ key: first.key, posters: ["https://img/a.jpg"] }],
      [first.key],
    );

    expect(changed).toBe(true);
    expect(getCachedFacetPosters(first.key)).toEqual(["https://img/a.jpg"]);
    expect(missingFacetPreviewKeys([first, second])).toEqual([second.key]);
  });

  it("records server-skipped keys as empty so they never refetch", () => {
    storeFacetPreviews([], [second.key]);

    expect(getCachedFacetPosters(second.key)).toEqual([]);
    expect(missingFacetPreviewKeys([second])).toEqual([]);
  });

  it("tolerates malformed responses without caching garbage", () => {
    const changed = storeFacetPreviews(
      [{ key: third.key, posters: "not-an-array" }, { nope: true }, null],
      [third.key],
    );

    expect(changed).toBe(true);
    expect(getCachedFacetPosters(third.key)).toEqual([]);
  });
});
