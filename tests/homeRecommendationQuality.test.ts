import { describe, expect, it } from "@jest/globals";
import { getHomeSignalReleaseDistanceDays } from "../lib/homeCurrentSignal";
import { getHomeEditorialDailyChartRank } from "../lib/homeEditorialSeeds";
import { rankHomeShows } from "../lib/homeRanking";
import { buildColdStartHomeShelfItems, buildPersonalHomeShelfItems } from "../lib/homeStarterShelf";
import { rotateHomeRailForEpoch } from "../lib/homeSurfaceRotation";
import { accumulateSignals, normalizeSemanticScores, rankCandidates } from "../lib/plotlist/recsRanking";
import { buildTasteSignals } from "../lib/plotlist/tasteSignals";
import {
  buildForYouRailCandidates, buildHeatRailCandidates, buildFreshRailCandidates,
  buildQualityRailCandidates, buildQuickRailItems, toRailItem, type CatalogItem,
} from "../lib/useHomeData";

const now = Date.UTC(2026, 11, 13, 12);
const show = (id: string, changes: Partial<CatalogItem> = {}): CatalogItem => ({
  _id: id, title: id, posterUrl: "poster", genreIds: [18], year: 2026,
  externalSource: "tmdb", externalId: id, tmdbPopularity: 72, tmdbVoteAverage: 8, tmdbVoteCount: 700,
  ...changes,
});

describe("recommendation evidence", () => {
  it("gives a low rating and a drop priority over binge history", () => {
    const { signals } = buildTasteSignals({
      states: [
        { showId: "drop", status: "dropped", updatedAt: now },
        { showId: "poor", status: "finished", updatedAt: now },
      ],
      reviews: [{ showId: "poor", rating: 1, at: now, episode: false }],
      logs: ["drop", "poor", "binge"].map((showId) => ({ showId, at: now, count: 150 })),
      favorites: ["favorite"],
    }, now);
    const weights = accumulateSignals(signals, now);
    expect(weights.get("poor")).toBeLessThan(0);
    expect(weights.get("drop")).toBeLessThan(0);
    expect(weights.get("binge")).toBeLessThan(weights.get("favorite")!);
  });

  it("does not count every episode rating as a separate favorite", () => {
    const { signals } = buildTasteSignals({
      states: [], logs: [], favorites: ["favorite"],
      reviews: Array.from({ length: 200 }, () => ({ showId: "ep", rating: 5, at: now, episode: true })),
    }, now);
    const weights = accumulateSignals(signals, now);
    expect(weights.get("ep")).toBeLessThan(weights.get("favorite")!);
  });

  it("keeps distinctions in a compressed neighborhood with an outlier and tied scores", () => {
    const normalized = normalizeSemanticScores([0.1, 0.61, 0.61, 0.62, 0.63].map((semanticScore) => ({ semanticScore })));
    expect(normalized[1]).toEqual(normalized[2]);
    expect(normalized[4].semanticScore - normalized[1].semanticScore).toBeGreaterThan(0.15);
  });

  it("uses facet affinity to resolve close matches and emits each show once", () => {
    const results = rankCandidates([
      { showId: "generic", semanticScore: 0.8, facetAffinity: 0 },
      { showId: "specific", semanticScore: 0.77, facetAffinity: 1 },
      { showId: "specific", semanticScore: 0.6, facetAffinity: 0.5 },
    ], { limit: 10, nowYear: 2026 });
    expect(results.map((item) => item.showId)).toEqual(["specific", "generic"]);
  });
});

describe("home ranking end to end", () => {
  it("carries a strong older match through the client, even when a recent title is streamable", () => {
    const forYou = ["rare", "popular", "other", "third"].map((id, i) => ({
      rank: i + 1, show: show(id, i === 0 ? { year: 2008, tmdbVoteAverage: 8.8, tmdbPopularity: 5 } : {}),
    }));
    const picks = buildForYouRailCandidates({
      forYou, fallback: [], availableIds: new Set(["popular"]), heroSlides: [], now,
    });
    const items = buildPersonalHomeShelfItems({
      forYou: picks.map((item) => toRailItem(item, now)!),
      fresh: [toRailItem(show("generic"), now)!], quick: [], critics: [], heat: [], now,
    });
    expect(items[0].title).toBe("rare");
    expect(items.slice(0, 4).every((item) => item.personalRank)).toBe(true);
  });

  it("keeps sparse ranked picks free of unfiltered discovery filler", () => {
    const picks = buildForYouRailCandidates({
      forYou: [{ rank: 1, show: show("match") }],
      fallback: [show("dropped"), show("other")], heroSlides: [], now,
    });
    const shelf = buildPersonalHomeShelfItems({
      forYou: picks.map((item) => toRailItem(item, now)!),
      heat: [toRailItem(show("dropped"), now)!], critics: [], fresh: [], quick: [], now,
    });
    expect(shelf.map((item) => item.title)).toEqual(["match"]);
  });

  it("keeps upcoming titles out of Acclaimed even with high advance ratings", () => {
    const picks = buildQualityRailCandidates({
      critics: [show("future", { releaseDate: "2026-12-15", tmdbVoteAverage: 10 }),
        ...["a", "b", "c", "d"].map((id) => show(id))],
      qualitySeeds: [], weeklyTrending: [], rising: [], premieres: [],
      trending: [], forYouRaw: [], heroSlides: [], seenRails: [], now,
    });
    expect(picks).toHaveLength(4);
    expect(picks.map((item) => item.title)).not.toContain("future");
  });

  it("does not use database write times or expired chart ranks as new releases", () => {
    const [old, updated] = [0, now].map((updatedAt) =>
      rankHomeShows([show("old", { updatedAt, year: 2010 })], { lane: "fresh", now })[0]);
    expect(updated.homeScore).toBe(old.homeScore);
    expect(updated.homeReasons).not.toContain("fresh");
    expect(getHomeEditorialDailyChartRank("Widow's Bay", now)).toBeNull();
    expect(getHomeSignalReleaseDistanceDays({ releaseDate: "2025-12-13" }, now)).toBe(-365);
  });

  it("puts real returning seasons above debut years and rejects stale and distant launches", () => {
    const rows = buildFreshRailCandidates({
      premieres: [
        show("old", { releaseDate: "2025-12-13" }), show("distant", { releaseDate: "2027-02-02" }),
        show("return", { year: 2012, releaseDate: "2026-12-12" }),
        show("this year"), show("debut", { releaseDate: "2026-11-28" }), show("recent"),
      ],
      curatedNewOrBack: [], airing: [], rising: [], weeklyTrending: [], trending: [], forYou: [], heroSlides: [], now,
    });
    expect(rows[0].title).toBe("return");
    expect(rows).toHaveLength(4);
    expect(toRailItem(rows[0], now)?.signal).toBe("Season premiere Dec 12");
  });

  it("combines independent trend sources and excludes future launches", () => {
    const rising = show("rising");
    const rows = buildHeatRailCandidates({
      trending: [{ show: show("filler"), rank: 1, score: 0.9, logCount: 0 }],
      dailyTrending: [show("future", { releaseDate: "2026-12-15" }), show("daily"), rising],
      rising: [rising, show("another")], weeklyTrending: [rising, show("weekly")],
      curatedDemand: [], forYou: [], heroSlides: [], now,
    });
    expect(rows[0].title).toBe("rising");
    expect(rows.filter((item) => item.title === "rising")).toHaveLength(1);
    expect(rows.map((item) => item.title)).not.toContain("future");
  });

  it("uses different evidence for quick, acclaimed and fresh rankings", () => {
    const pool = [
      show("short", { runtimeMinutes: 22 }),
      show("acclaimed", { runtimeMinutes: 41, tmdbVoteAverage: 8.9, tmdbVoteCount: 8500 }),
      show("new", { runtimeMinutes: 40, releaseDate: "2026-12-13" }),
      show("other", { runtimeMinutes: 38 }),
      show("long", { runtimeMinutes: 65 }),
    ];
    expect(rankHomeShows(pool, { lane: "critics", now })[0].title).toBe("acclaimed");
    expect(rankHomeShows(pool, { lane: "fresh", now })[0].title).toBe("new");
    const quick = buildQuickRailItems({
      quickRaw: pool, quickSeedRaw: [], risingRaw: [], tmdbTrendingRaw: [], heroSlides: [],
      forYou: [], heat: [], fresh: [], critics: [], now,
    });
    expect(quick[0].title).toBe("short");
    expect(quick.map((item) => item.title)).not.toContain("long");
  });

  it("varies the cold shelf across sources and bounds displacement on later visits", () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ key: String(i), title: String(i), year: 2026 }));
    const shelf = buildColdStartHomeShelfItems({
      fresh: items.slice(0, 10), heat: items.slice(10, 20), critics: items.slice(20),
      forYou: [], quick: [], now, limit: 3,
    });
    expect(shelf.map((item) => item.key)).toEqual(["0", "10", "20"]);
    for (let epoch = 0; epoch < 40; epoch++) {
      const rotated = rotateHomeRailForEpoch(items, "for-you", { epoch, keepTop: 3 });
      expect(rotated.slice(0, 3)).toEqual(items.slice(0, 3));
      expect(rotated.every((item, i) => Math.abs(Number(item.key) - i) <= 3)).toBe(true);
    }
  });
});
