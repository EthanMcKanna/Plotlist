// Pure ranking math for recommendations v2 (api/_lib/recs.ts orchestrates the
// data access; everything here is deterministic and unit-tested).

export type TasteSignal = {
  showId: string;
  weight: number;
  at: number;
};

export type ScoredCandidate = {
  showId: string;
  semanticScore: number;
  voteAverage?: number | null;
  voteCount?: number | null;
  popularity?: number | null;
  year?: number | null;
  genreIds?: number[] | null;
  facetKeys?: string[];
  facetAffinity?: number;
  coWatch?: boolean;
};

export type RankedRecommendation = ScoredCandidate & {
  finalScore: number;
  reasons: string[];
};

const HALF_LIFE_MS = 180 * 24 * 60 * 60 * 1000;
const DECAY_FLOOR = 0.25;

// Recency decay keeps last month's obsession louder than a show finished two
// years ago, without ever fully silencing old favorites.
export function decayWeight(weight: number, at: number, now: number) {
  const age = Math.max(0, now - at);
  const decay = Math.max(DECAY_FLOOR, 0.5 ** (age / HALF_LIFE_MS));
  return weight * decay;
}

export function signalWeightForWatchStatus(status: string): number {
  switch (status) {
    case "watching":
    case "caught_up":
      return 1.2;
    case "completed":
    case "finished":
      return 1.0;
    case "watchlist":
      return 0.35;
    // Paused reads as lukewarm: they cared enough to start, not enough to
    // keep going right now.
    case "paused":
      return 0.15;
    case "dropped":
      return -0.8;
    default:
      return 0.3;
  }
}

// reviews.rating is on a 0–5 scale.
export function signalWeightForRating(rating: number): number {
  if (rating >= 4.5) return 1.9;
  if (rating >= 4) return 1.4;
  if (rating >= 3.5) return 0.8;
  if (rating >= 3) return 0.3;
  if (rating >= 2.5) return 0;
  return -1.2;
}

export function accumulateSignals(
  signals: TasteSignal[],
  now: number,
): Map<string, number> {
  const byShow = new Map<string, number>();
  for (const signal of signals) {
    const decayed = decayWeight(signal.weight, signal.at, now);
    byShow.set(signal.showId, (byShow.get(signal.showId) ?? 0) + decayed);
  }
  return byShow;
}

// Bayesian quality prior on the TMDB 10-scale: shrink vote_average toward a
// neutral 7.0 by vote volume so a 9.2 with 40 votes doesn't beat an 8.6 with
// 200k votes. Returned in [0, 1].
export function qualityPrior(voteAverage?: number | null, voteCount?: number | null) {
  const votes = Math.max(0, voteCount ?? 0);
  const average = voteAverage ?? 0;
  if (votes === 0 || average <= 0) return 0.35;
  const shrunk = (votes * average + 300 * 7.0) / (votes + 300);
  return Math.min(1, Math.max(0, (shrunk - 5.0) / 4.0));
}

export function freshnessScore(year?: number | null, nowYear?: number) {
  const currentYear = nowYear ?? new Date().getUTCFullYear();
  if (!year) return 0.3;
  const age = currentYear - year;
  if (age < 0) return 0;
  if (age === 0) return 1;
  if (age === 1) return 0.85;
  if (age <= 3) return 0.65;
  if (age <= 7) return 0.45;
  if (age <= 15) return 0.3;
  return 0.2;
}

function popularityScore(popularity?: number | null) {
  return Math.min(1, Math.log1p(Math.max(0, popularity ?? 0)) / Math.log1p(500));
}

// A faceted match is strongest when both the viewer and the candidate
// express that interest. Bound secondary matches so a long tag list cannot win.
export function facetAffinity(
  facets: Array<{ key: string; score: number }>,
  preferences: ReadonlyMap<string, number>,
) {
  let first = 0;
  let second = 0;
  for (const facet of facets) {
    const match = (preferences.get(facet.key) ?? 0) * facet.score;
    if (match > first) {
      second = first;
      first = match;
    } else if (match > second) second = match;
  }
  return Math.min(1, first + second * 0.2);
}

// Approximate vector distances are compressed. Blend each score's position
// in this neighborhood with its relative distance. A single outlier cannot
// flatten all the useful distinctions in the middle. Ties share a midrank.
export function normalizeSemanticScores<T extends { semanticScore: number }>(
  candidates: T[],
  floor = 0.35,
  ceil = 0.95,
): T[] {
  if (!candidates.length) return candidates;
  const values = candidates.map((item) => item.semanticScore).sort((a, b) => a - b);
  const last = values.length - 1;
  const span = values[last] - values[0];
  const byScore = new Map<number, number>();
  for (let start = 0; start <= last; ) {
    let end = start;
    while (end < last && values[end + 1] === values[start]) end++;
    const position = span <= 1e-9 ? 0.5 :
      0.6 * (start + end) / (2 * last) + 0.4 * (values[start] - values[0]) / span;
    byScore.set(values[start], floor + position * (ceil - floor));
    start = end + 1;
  }
  return candidates.map((candidate) => ({
    ...candidate,
    semanticScore: byScore.get(candidate.semanticScore)!,
  }));
}

export type RankOptions = {
  limit: number;
  excludeShowIds?: Set<string>;
  diversityStrength?: number;
  semanticWeight?: number;
  nowYear?: number;
};

function similarity<T>(left: Set<T>, right: Set<T>) {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const value of left) if (right.has(value)) shared++;
  return shared / (left.size + right.size - shared);
}

// Score relevance once, then maintain maximum similarity to any pick and
// discourage consecutive near-duplicates. A drama and a comedy already
// somewhere in the list do not make every comedy-drama a duplicate.
export function rankCandidates(
  candidates: ScoredCandidate[],
  options: RankOptions,
): RankedRecommendation[] {
  const diversity = options.diversityStrength ?? 0.16;
  const semanticWeight = options.semanticWeight ?? 0.58;
  const nowYear = options.nowYear ?? new Date().getUTCFullYear();
  const unique = new Map<string, ScoredCandidate>();
  for (const candidate of candidates) {
    if (options.excludeShowIds?.has(candidate.showId) || !Number.isFinite(candidate.semanticScore)) continue;
    if ((unique.get(candidate.showId)?.semanticScore ?? -Infinity) < candidate.semanticScore) {
      unique.set(candidate.showId, candidate);
    }
  }
  const pool = Array.from(unique.values(), (candidate) => {
    const quality = qualityPrior(candidate.voteAverage, candidate.voteCount);
    const fresh = freshnessScore(candidate.year, nowYear);
    const pop = popularityScore(candidate.popularity);
    const affinity = candidate.facetAffinity;
    const relevance = affinity === undefined
      ? candidate.semanticScore
      : 0.78 * candidate.semanticScore + 0.22 * affinity;
    const prior = 0.64 * quality + 0.25 * fresh + 0.11 * pop;
    const finalScore = semanticWeight * relevance + (1 - semanticWeight) * prior +
      (candidate.coWatch ? 0.08 : 0);
    const reasons: string[] = [];
    if (relevance >= 0.7) reasons.push("taste");
    if (quality >= 0.62) reasons.push("quality");
    if (pop >= 0.7) reasons.push("heat");
    if (fresh >= 0.85) reasons.push("fresh");
    return {
      item: { ...candidate, finalScore, reasons },
      genres: new Set(candidate.genreIds),
      facets: new Set(candidate.facetKeys),
      maxSimilarity: 0,
    };
  });
  const picked: RankedRecommendation[] = [];
  let previous: (typeof pool)[number] | undefined;
  while (picked.length < options.limit && pool.length) {
    let best = 0;
    let highest = -Infinity;
    for (let index = 0; index < pool.length; index++) {
      const entry = pool[index];
      let near = 0;
      if (previous && diversity) {
        const genres = similarity(entry.genres, previous.genres);
        const facets = similarity(entry.facets, previous.facets);
        near = 0.35 * genres + 0.65 * facets;
        entry.maxSimilarity = Math.max(near, entry.maxSimilarity);
      }
      const score = entry.item.finalScore - diversity * (0.65 * entry.maxSimilarity + 0.35 * near);
      if (score > highest) {
        best = index;
        highest = score;
      }
    }
    [previous] = pool.splice(best, 1);
    picked.push(previous.item);
  }
  return picked;
}

// Aggregates seed facets into the profile's top facets: facet score weighted
// by how much the user loved the show it came from.
export function aggregateProfileFacets(
  seeds: Array<{ weight: number; facets: Array<{ key: string; score: number }> }>,
  limit = 8,
): Array<{ key: string; score: number }> {
  const totals = new Map<string, number>();
  for (const seed of seeds) {
    // A dislike says less about every theme of the show than an explicit
    // favorite does. Repeated dislikes can still suppress an entire theme.
    const weight = seed.weight < 0 ? 0.5 * seed.weight : seed.weight;
    for (const facet of seed.facets) {
      totals.set(facet.key, (totals.get(facet.key) ?? 0) + facet.score * weight);
    }
  }
  const max = Math.max(1e-6, ...totals.values());
  return Array.from(totals.entries())
    .filter(([, score]) => score > 0)
    .map(([key, score]) => ({ key, score: Number((score / max).toFixed(4)) }))
    .sort((left, right) => right.score - left.score || left.key.localeCompare(right.key))
    .slice(0, limit);
}

// Taste-match calibration against a null distribution of random watcher
// pairs. Profile centroids all live in one tight "TV cone": measured over
// 79,800 synthetic random-taste profile pairs built from the real catalog
// vectors (popularity-biased baskets of 8–40 shows, decayed weights,
// 2026-07-10), pair cosine is mean 0.97374 ± 0.0102 — an uncalibrated cosine
// would read ~98% for every pair of humans. The percent below is Φ-style:
// "more similar than X% of random watcher pairs". An average pair reads 50;
// +1σ ≈ 75; −1σ ≈ 25. Re-derive with scratchpad taste-calibration when the
// embedding version changes.
export const TASTE_MATCH_CALIBRATION = {
  nullMean: 0.97374,
  nullStd: 0.0102,
  slope: 1.1,
};

export function tasteMatchPercent(cosine: number) {
  const clamped = Math.max(-1, Math.min(1, cosine));
  const z = (clamped - TASTE_MATCH_CALIBRATION.nullMean) / TASTE_MATCH_CALIBRATION.nullStd;
  const phi = 1 / (1 + Math.exp(-TASTE_MATCH_CALIBRATION.slope * z));
  return Math.max(1, Math.min(99, Math.round(100 * phi)));
}

export type TasteMatchTier = {
  key: string;
  label: string;
  blurb: string;
};

// Anchors the percent — a bare number is meaningless without knowing what a
// typical pair scores (50 = average pair of watchers, by construction).
export function tasteMatchTier(percent: number): TasteMatchTier {
  if (percent >= 85) {
    return {
      key: "kindred",
      label: "Kindred spirits",
      blurb: "You two could swap watchlists and barely notice.",
    };
  }
  if (percent >= 70) {
    return {
      key: "very-similar",
      label: "Very similar",
      blurb: "Way more alike than most pairs of watchers.",
    };
  }
  if (percent >= 55) {
    return {
      key: "in-common",
      label: "Plenty in common",
      blurb: "More alike than the average pair of watchers.",
    };
  }
  if (percent >= 40) {
    return {
      key: "some-overlap",
      label: "Some overlap",
      blurb: "A few shared lanes, plenty to trade.",
    };
  }
  if (percent >= 25) {
    return {
      key: "different-lanes",
      label: "Different lanes",
      blurb: "You watch different worlds — great for discovery.",
    };
  }
  return {
    key: "opposites",
    label: "Opposites attract",
    blurb: "Almost no overlap — their shelf is uncharted territory.",
  };
}

// Cross-rail dedupe for rails that were fetched in parallel against the same
// exclusion set: drop anything an earlier rail already claimed, trim to the
// rail's limit, renumber ranks, and register the survivors so the next rail
// skips them. Mutates `used` on purpose — it is the running claim set.
export function dedupeRailItems<T extends { _id: string; rank?: number }>(
  items: readonly T[],
  used: Set<string>,
  limit: number,
  minimum = 1,
): T[] {
  const kept: T[] = [];
  for (const item of items) {
    if (kept.length >= limit) break;
    if (used.has(item._id)) continue;
    used.add(item._id);
    kept.push({ ...item, rank: kept.length + 1 });
  }
  if (kept.length < minimum) {
    // The rail will be hidden. Release its candidates to later rails.
    for (const item of kept) used.delete(item._id);
    return [];
  }
  return kept;
}
