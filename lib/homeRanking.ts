import { getHomeSignalReleaseDistanceDays, hasExplicitCurrentHomeSignal } from "./homeCurrentSignal";
import { qualityPrior } from "./plotlist/recsRanking";

export type HomeRankableShow = {
  _id?: string | null;
  showId?: string | null;
  externalSource?: string | null;
  externalId?: string | number | null;
  title?: string | null;
  year?: number | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  overview?: string | null;
  genreIds?: number[] | null;
  tmdbPopularity?: number | null;
  tmdbVoteAverage?: number | null;
  tmdbVoteCount?: number | null;
  homeSignal?: string | null;
  updatedAt?: number | null;
  releaseDate?: string | null;
  runtimeMinutes?: number | null;
  trendRank?: number;
  momentum?: number;
  personalRank?: number;
};

export type HomeReasonSignal = "quality" | "heat" | "fresh" | "taste";

export type HomeRankedShow<T extends HomeRankableShow> = T & {
  homeScore: number;
  homeReasons: HomeReasonSignal[];
};

export type HomeLane = "discovery" | "personal" | "hero" | "heat" | "fresh" | "critics" | "quick" | "provider";

export type HomeRankingOptions = {
  lane?: HomeLane;
  availableIds?: ReadonlySet<string>;
  /** Stop after this many picks, scoring against the entire pool. */
  limit?: number;
  now?: number;
  genreWeights?: Record<string, number>;
  seenKeys?: Iterable<string>;
  seedKeys?: Iterable<string>;
  maxPopularity?: number;
  diversityStrength?: number;
  preferFresh?: boolean;
};

export function getHomeShowKey(show: HomeRankableShow | null | undefined) {
  if (!show) return null;
  if (show._id) return show._id;
  if (show.showId) return show.showId;
  if (show.externalSource && show.externalId !== undefined && show.externalId !== null) {
    return `${show.externalSource}:${show.externalId}`;
  }
  if (show.externalId !== undefined && show.externalId !== null) {
    return String(show.externalId);
  }
  if (show.title) {
    return `${show.title}:${show.year ?? ""}`.toLowerCase();
  }
  return null;
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function freshnessScore(show: HomeRankableShow, now: number, year: number) {
  // A catalog write is not a release. Only air dates, current editorial
  // context and (as a weak prior) the debut year contribute here.
  const days = getHomeSignalReleaseDistanceDays(show, now);
  if (days !== null) {
    if (days > 45) return 0;
    if (days > 0) return 0.94 * 0.5 ** (days / 55);
    return 0.5 ** (-days / 75);
  }
  if (hasExplicitCurrentHomeSignal(show, { now })) return 0.95;
  if (!show.year || show.year > year) return 0;
  return 0.68 * 0.5 ** ((year - show.year) / 1.7);
}

function tasteScore(show: HomeRankableShow, weights: Record<string, number>) {
  const genres = show.genreIds ?? [];
  const raw = genres.reduce((sum, id) => sum + (weights[id] ?? 0), 0);
  return Math.max(-1, Math.min(1, raw / Math.sqrt(Math.max(1, genres.length))));
}

// A service match is a tie-breaker. Missing provider data is common, so it
// must never push the strongest recommendations to the end of the shelf.
function scoreShow(show: HomeRankableShow, options: HomeRankingOptions, now: number, year: number) {
  const quality = qualityPrior(show.tmdbVoteAverage, show.tmdbVoteCount);
  const pop = clamp01(Math.log1p(Math.max(0, show.tmdbPopularity ?? 0)) /
    Math.log1p(Math.min(1000, Math.max(150, options.maxPopularity ?? 500))));
  const fresh = freshnessScore(show, now, year);
  const taste = options.genreWeights ? tasteScore(show, options.genreWeights) : 0;
  const match = show.personalRank ? 1 / (1 + (show.personalRank - 1) / 8) : 0;
  const heat = show.momentum ?? (show.trendRank ? 1 / (1 + (show.trendRank - 1) / 8) : 0);
  const minutes = show.runtimeMinutes;
  const short = minutes && minutes > 0 ? clamp01((48 - minutes) / 26) : 0.32;
  const available = show.externalId != null && options.availableIds?.has(String(show.externalId));
  const lane = options.lane ?? (options.preferFresh ? "provider" : "discovery");
  let score: number;
  switch (lane) {
    case "personal":
      // Use the ordinal position after server diversification, not the raw
      // embedding similarity. Preserve a strong long-tail match.
      score = match
        ? 0.85 * match + 0.1 * quality + 0.05 * fresh
        : 0.33 * taste + 0.34 * quality + 0.22 * fresh + 0.11 * pop;
      if (available) score += 0.03;
      break;
    case "heat":
      score = 0.49 * heat + 0.22 * pop + 0.18 * quality + 0.11 * fresh;
      break;
    case "fresh":
      score = 0.58 * fresh + 0.29 * quality + 0.13 * pop;
      break;
    case "critics":
      score = 0.84 * quality + 0.12 * fresh + 0.04 * pop;
      break;
    case "quick":
      score = 0.36 * short + 0.39 * quality + 0.18 * fresh + 0.07 * pop;
      break;
    case "hero":
      score = 0.27 * quality + 0.29 * fresh + 0.16 * pop +
        0.19 * Math.max(match, heat) + (show.backdropUrl ? 0.09 : 0);
      break;
    case "provider":
      score = 0.43 * quality + 0.35 * fresh + 0.22 * pop + 0.26 * taste;
      break;
    default:
      score = 0.46 * quality + 0.26 * pop + 0.28 * fresh + 0.28 * taste;
  }
  const reasons: HomeReasonSignal[] = [];
  if (quality >= 0.62) reasons.push("quality");
  if (heat >= 0.5 || pop >= 0.72) reasons.push("heat");
  if (fresh >= 0.65) reasons.push("fresh");
  if (taste >= 0.35 || match) reasons.push("taste");
  return { score, reasons };
}

function genreOverlap(leftGenres: Set<number>, rightGenres: number[]) {
  if (leftGenres.size === 0 || rightGenres.length === 0) return 0;
  let shared = 0;
  rightGenres.forEach((genreId) => {
    if (leftGenres.has(genreId)) shared += 1;
  });
  return shared / Math.max(leftGenres.size, rightGenres.length);
}

export function rankHomeShows<T extends HomeRankableShow>(
  candidates: T[],
  options: HomeRankingOptions = {},
): HomeRankedShow<T>[] {
  const now = options.now ?? Date.now();
  const seenKeys = new Set(options.seenKeys ?? []);
  const seedKeys = new Set(options.seedKeys ?? []);
  const year = new Date(now).getFullYear();
  const externalKeys = new Set<string>();
  const unique = new Map<string, T>();

  candidates.forEach((show) => {
    if (!show.title || !show.posterUrl) return;
    const key = getHomeShowKey(show);
    const external = show.externalId == null ? null : `${show.externalSource ?? "tmdb"}:${show.externalId}`;
    if (!key || seenKeys.has(key) || unique.has(key)) return;
    if (external && (seenKeys.has(external) || externalKeys.has(external))) return;
    if (external) externalKeys.add(external);
    unique.set(key, show);
  });

  const scored = Array.from(unique.values()).map((show, order) => {
    const { score, reasons } = scoreShow(show, options, now, year);
    const key = getHomeShowKey(show);
    const seedBoost = key && seedKeys.has(key) ? 0.08 : 0;
    return {
      item: show,
      score: score + seedBoost,
      reasons,
      order,
      maxOverlap: 0,
      genreSet: new Set(show.genreIds ?? []),
      genreList: show.genreIds ?? [],
    };
  });

  type ScoredEntry = (typeof scored)[number];
  const selected: ScoredEntry[] = [];
  const remaining = scored;
  const diversityStrength = options.diversityStrength ?? 0.16;

  const limit = options.limit ?? remaining.length;
  while (remaining.length > 0 && selected.length < limit) {
    const lastPick = selected[selected.length - 1];
    let bestIndex = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    let bestOrder = Number.POSITIVE_INFINITY;
    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      // Only the latest pick can increase this candidate's maximum.
      // Comparing with the entire prefix again made a full ranking cubic.
      const near = lastPick && diversityStrength !== 0
        ? genreOverlap(candidate.genreSet, lastPick.genreList)
        : 0;
      candidate.maxOverlap = Math.max(candidate.maxOverlap, near);
      const diversifiedScore = candidate.score -
        (candidate.maxOverlap * 0.8 + near * 0.2) * diversityStrength;
      // Exact ties fall back to original score order so removal order below
      // can never change the output.
      if (
        diversifiedScore > bestScore ||
        (diversifiedScore === bestScore && candidate.order < bestOrder)
      ) {
        bestScore = diversifiedScore;
        bestIndex = index;
        bestOrder = candidate.order;
      }
    }
    const next = remaining[bestIndex];
    remaining[bestIndex] = remaining[remaining.length - 1];
    remaining.pop();
    selected.push(next);
  }

  return selected.map(({ item, score, reasons }) => ({
    ...item,
    homeScore: Number(score.toFixed(4)),
    homeReasons: reasons,
  }));
}
