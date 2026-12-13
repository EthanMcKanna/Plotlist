import { describe, expect, it } from "@jest/globals";
import { facetFit } from "../api/_lib/facet-fit";
import { discoveryChoices, relatedEvidence } from "../lib/plotlist/discoveryFacets";
import { relatedShows } from "../lib/relatedShows";

describe("discovery from assigned categories", () => {
  it("preserves sparse metadata and co-productions while screening known contradictions", () => {
    expect(facetFit("german-series", { originCountries: ["US", "DE"] })).toBe(1);
    expect(facetFit("german-series", { originCountries: ["US"] })).toBe(0);
    expect(facetFit("german-series", {})).toBe(1);
    expect(facetFit("cozy-crime", { genreIds: [99, 80] })).toBe(0);
    expect(facetFit("cozy-crime", { genreIds: [9648, 18] })).toBe(1);
    expect(facetFit("cozy-crime", { genreIds: [] })).toBe(1);
    expect(facetFit("mind-bending", { genreIds: [35] })).toBe(1);
  });

  it("favors a shared story over a common origin and never invents overlap", () => {
    const origin = { key: "french-series", score: 1 };
    const mood = { key: "slow-burn", score: 0.85 };
    const source = [origin, mood];
    expect(relatedEvidence(source, [mood]).affinity).toBeGreaterThan(relatedEvidence(source, [origin]).affinity);
    expect(relatedEvidence(source, [origin, mood]).keys).toEqual(["slow-burn", "french-series"]);
    expect(relatedEvidence(source, [{ key: "cozy-crime", score: 1 }])).toEqual({ keys: [], affinity: 0 });
    expect(relatedEvidence(source, [])).toEqual({ keys: [], affinity: 0 });
  });

  it("offers distinct subsets with accurate counts and ignores stale assignments", () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({
      facetKeys: [
        "cozy-crime",
        ...(i < 5 ? ["slow-burn", "slow-burn", "mind-bending"] : ["feel-good", "unknown"]),
        ...(i < 2 ? ["romantic"] : []),
      ],
    }));
    expect(discoveryChoices(rows, 3, 7)).toEqual([
      { key: "slow-burn", title: "Slow Burn", count: 5 },
      { key: "feel-good", title: "Feel-Good", count: 3 },
    ]);
    expect(discoveryChoices([{}, {}], 2, 4)).toEqual([]);
  });

  it("never sends optimistic records or unresolved local IDs to catalog ingest", () => {
    const tv = { title: "Series", poster_path: "/art.jpg" };
    expect(relatedShows([
      { ...tv, _id: "optimistic:1", externalId: "42" },
      { ...tv, show: { ...tv, _id: "optimistic:2" }, showId: "local" },
      { ...tv, showId: "optimistic:3" },
      { ...tv, _id: "temporary" }, { ...tv, id: 0 }, { ...tv, _id: "tmdb:bad" },
    ], "source")).toEqual([]);
  });

  it("uses real routes for resolved matches and rejects the source and duplicate external IDs", () => {
    const tv = { title: "Series", poster_path: "/art.jpg", first_air_date: "2023-05-02" };
    const result = relatedShows([
      { ...tv, showId: "source" }, { ...tv, id: 10 }, { ...tv },
      { ...tv, showId: "local", externalId: "11", sharedFacetKeys: ["slow-burn", "unknown"] },
      { ...tv, id: 11 }, { ...tv, _id: "tmdb:12" }, { ...tv, id: 12 },
    ], "source", "10");
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ showId: "local", facetKeys: ["slow-burn"], year: 2023 });
    expect(result[1]).toMatchObject({
      showId: undefined, externalId: "12", posterUrl: "https://image.tmdb.org/t/p/w342/art.jpg",
    });
  });
});
