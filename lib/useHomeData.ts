import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import { api } from "./plotlist/api";
import { getApiBaseUrl } from "./api/env";
import { useAuth, usePaginatedQuery, useQuery } from "./plotlist/react";
import { callAction, callQuery } from "./plotlist/rpc";
import { queryClient } from "./queryClient";
import { isHomeSurfaceQueryKey } from "./homeRefreshScope";
import {
  getHomeEditorialCurrentDemandSeedItems,
  getHomeEditorialDailyChartRank,
  getHomeEditorialDemandConfidenceScore,
  getHomeEditorialSeedItemByTitle,
  getHomeEditorialSeedItems,
  getHomeEditorialSeedItemsByRationale,
  getHomeEditorialProviderSeedItems,
  getHomeEditorialPlatformKeyByTitle,
  type HomeEditorialProviderKey,
} from "./homeEditorialSeeds";
import { getHomeShowKey, rankHomeShows } from "./homeRanking";
import {
  getHomeReferenceYear,
  getHomeSignalReleaseDistanceDays,
  hasChartOnlyHomeSignal,
  hasReleaseWindowHomeSignal,
  isHomeReleaseWindowNear,
} from "./homeCurrentSignal";
import { sortFreshRailItemsByReleaseProximity } from "./homeFreshRail";
import {
  rotateHomeRailForEpoch,
} from "./homeSurfaceRotation";
import {
  sortProviderRoomItemsForFreshness,
  sortProviderRoomsForFreshness,
} from "./providerRoomFreshness";
import { getHomepageCatalogDiagnostics } from "./homepageCatalogHealth";
import {
  getHomeWarmCatalog,
  getHomeWarmForYou,
  getHomeWarmTrending,
  recordHomeWarmCatalog,
  recordHomeWarmForYou,
  recordHomeWarmTrending,
} from "./homeWarmCache";
import {
  buildStreamingAvailabilityIndex,
  filterSectionsToStreamingProviders,
  normalizeStreamingProviderKeys,
} from "./streamingProviders";
import { buildFriendActivity, type FriendActivityEntry } from "./friendsActivity";
import {
  getHomeRailIdentityKeys,
  removeOrDemotePreviewedHomeRailItems,
} from "./homeRailIdentity";
import { shouldLoadEditorialSeedRail } from "./homeRailHealth";
import { markHomeSettled } from "./homeSettled";
import type { HeroSlide } from "../components/HeroCarousel";
import type { ProviderRoom } from "./providerRoom";
import type { SignatureRailItem } from "../components/SignatureRail";

export {
  sortProviderRoomItemsForFreshness,
  sortProviderRoomsForFreshness,
} from "./providerRoomFreshness";

const GENRE_LABELS: Record<number, string> = {
  16: "Animated",
  18: "Drama",
  35: "Comedy",
  37: "Western",
  80: "Crime",
  99: "Docuseries",
  9648: "Mystery",
  10751: "Family",
  10759: "Action",
  10762: "Kids",
  10763: "News",
  10764: "Reality",
  10765: "Sci-fi",
  10766: "Soap",
  10767: "Talk",
  10768: "War",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NOISY_TV_GENRE_IDS = new Set([10763, 10764, 10767]);
const SUPPRESSED_HOME_TITLE_KEYS = new Set([
  // TMDB occasionally surfaces episode-like rows in TV/provider lists.
  "berlin and the lady with an ermine",
]);
const MIN_POSTER_RAIL_ITEMS = 4;
// Depth each rail carries into the surface. The visible rail mounts a leading
// window and reveals the rest as the user scrolls (components/SignatureRail),
// so a deep pool costs nothing on the first frame; the server ships the
// lists in a slim projection so the deeper payload stays small.
export const HOME_RAIL_POOL_LIMIT = 30;
// Cross-rail dedupe keeps a rail distinct from the rails above it while it
// still has this many distinct items; below the floor, repeats fill in
// behind the distinct ones rather than leaving the rail short.
export const HOME_RAIL_DISTINCT_FLOOR = 12;
const TASTE_RAIL_LIMIT_PER_RAIL = 20;
const MIN_PROVIDER_ROOM_ITEMS = 4;
const MIN_EDITORIAL_PROVIDER_ROOM_ITEMS = 3;
const FRESH_FEED_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const EDITORIAL_SEED_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
// The initial network results commit in one batch (see the barrier in
// useHomeData) so the surface transitions from warm/skeleton content to
// settled content exactly once. The cap bounds how long one slow loader can
// hold everyone else's results back; past it, stragglers apply on arrival.
const HOME_INITIAL_COMMIT_CAP_MS = 4000;
// A cold launch has no settled rails to preserve. Show ready content
// promptly even when a slow recommendation request is still running.
const HOME_COLD_COMMIT_CAP_MS = 500;
const LIVE_HEAT_SIGNAL_PATTERN =
  /\b(airing|breakouts?|drops?|finale|launch|new|premiere|returns?|season|s\d+|today|tonight)\b/i;

// Stable fallbacks and query args: a fresh `?? []` array or inline args
// object per render would churn query keys and poison every downstream memo.
const EMPTY_ITEMS: any[] = [];
const EMPTY_QUERY_ARGS = {};
const TRENDING_SHOWS_QUERY_ARGS = { windowHours: 96, limit: HOME_RAIL_POOL_LIMIT };
const PEOPLE_PREVIEW_QUERY_ARGS = { limit: 4 };
const FEED_PAGINATION_OPTIONS = { initialNumItems: 6 };

export function getHomeDataGeneratedAt(
  now: Date | string | number = Date.now(),
) {
  const timestamp =
    now instanceof Date
      ? now.getTime()
      : typeof now === "number"
        ? now
        : Date.parse(now);
  return Number.isFinite(timestamp) ? timestamp : Date.now();
}

export type CatalogItem = {
  _id?: string;
  showId?: string;
  externalSource?: string;
  externalId?: string;
  title: string;
  year?: number | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  overview?: string | null;
  genreIds?: number[] | null;
  tmdbPopularity?: number | null;
  tmdbVoteAverage?: number | null;
  tmdbVoteCount?: number | null;
  homeSignal?: string | null;
  editorialTier?: "verified_current" | null;
  updatedAt?: number | null;
  runtimeMinutes?: number | null;
  releaseDate?: string | null;
  trendRank?: number;
  momentum?: number;
  personalRank?: number;
  homeScore?: number;
};

type RankedShowItem = {
  show?: CatalogItem | null;
  rank?: number;
  score?: number;
  reviewCount?: number;
  logCount?: number;
  statusCount?: number;
  homeScore?: number;
  homeReasons?: string[];
  _id?: string;
};

export type AnyShowItem = CatalogItem | RankedShowItem;

type ProviderConfig = {
  key: string;
  category: HomeEditorialProviderKey;
  label: string;
  logoUrl: string;
  tint: string;
  candidateProfile?: "broadcast" | "niche";
};

const TMDB_LOGO = (path: string) => `https://image.tmdb.org/t/p/w92${path}`;

const PROVIDERS: ProviderConfig[] = [
  {
    key: "netflix",
    category: "netflix",
    label: "Netflix",
    logoUrl: TMDB_LOGO("/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg"),
    tint: "#E50914",
  },
  {
    key: "apple_tv",
    category: "apple_tv",
    label: "Apple TV+",
    logoUrl: TMDB_LOGO("/mcbz1LgtErU9p4UdbZ0rG6RTWHX.jpg"),
    tint: "#A8A8A8",
  },
  {
    key: "max",
    category: "max",
    label: "Max",
    logoUrl: TMDB_LOGO("/jbe4gVSfRlbPTdESXhEKpornsfu.jpg"),
    tint: "#7B2CBF",
  },
  {
    key: "disney_plus",
    category: "disney_plus",
    label: "Disney+",
    logoUrl: TMDB_LOGO("/97yvRBw1GzX7fXprcF80er19ot.jpg"),
    tint: "#1F80E0",
  },
  {
    key: "hulu",
    category: "hulu",
    label: "Hulu",
    logoUrl: TMDB_LOGO("/bxBlRPEPpMVDc4jMhSrTf2339DW.jpg"),
    tint: "#1CE783",
  },
  {
    key: "peacock",
    category: "peacock",
    label: "Peacock",
    logoUrl: TMDB_LOGO("/2aGrp1xw3qhwCYvNGAJZPdjfeeX.jpg"),
    tint: "#8AC926",
    candidateProfile: "broadcast",
  },
  {
    key: "prime_video",
    category: "prime_video",
    label: "Prime Video",
    logoUrl: TMDB_LOGO("/pvske1MyAoymrs5bguRfVqYiM9a.jpg"),
    tint: "#00A8E1",
  },
  {
    key: "paramount_plus",
    category: "paramount_plus",
    label: "Paramount+",
    logoUrl: TMDB_LOGO("/fts6X10Jn4QT0X6ac3udKEn2tJA.jpg"),
    tint: "#0064FF",
  },
  {
    key: "mgm_plus",
    category: "mgm_plus",
    label: "MGM+",
    logoUrl: TMDB_LOGO("/ctiRpS16dlaTXQBSsiFncMrgWmh.jpg"),
    tint: "#D6B35A",
    candidateProfile: "niche",
  },
];

export type HomeCatalogDiagnostics = {
  failedCategories: string[];
  staleCategories: string[];
};

type HomeCatalogPayload = {
  risingNow?: CatalogItem[];
  breakoutPremieres?: CatalogItem[];
  criticsChoice?: CatalogItem[];
  quickPicks?: CatalogItem[];
  airingToday?: CatalogItem[];
  trendingDay?: CatalogItem[];
  trendingWeek?: CatalogItem[];
  providers?: Partial<Record<ProviderConfig["category"], CatalogItem[]>>;
  diagnostics: HomeCatalogDiagnostics;
};

type HomeCatalogAction = (args?: Record<string, unknown>) => Promise<unknown>;

function getEmptyHomeCatalogDiagnostics(): HomeCatalogDiagnostics {
  return {
    failedCategories: [],
    staleCategories: [],
  };
}

function toCatalogArray(value: unknown): CatalogItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is CatalogItem =>
      Boolean(item && typeof item === "object" && "title" in item),
  );
}

export function normalizeHomeCatalogPayload(value: unknown): HomeCatalogPayload {
  const payload =
    value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const providerPayload =
    payload.providers && typeof payload.providers === "object"
      ? (payload.providers as Record<string, unknown>)
      : {};

  return {
    risingNow: toCatalogArray(payload.risingNow),
    breakoutPremieres: toCatalogArray(payload.breakoutPremieres),
    criticsChoice: toCatalogArray(payload.criticsChoice),
    quickPicks: toCatalogArray(payload.quickPicks),
    airingToday: toCatalogArray(payload.airingToday),
    trendingDay: toCatalogArray(payload.trendingDay),
    trendingWeek: toCatalogArray(payload.trendingWeek),
    providers: Object.fromEntries(
      PROVIDERS.map((provider) => [
        provider.category,
        toCatalogArray(providerPayload[provider.category]),
      ]),
    ) as Partial<Record<ProviderConfig["category"], CatalogItem[]>>,
    diagnostics: getHomepageCatalogDiagnostics(payload),
  };
}

export function getRuntimeHomeEditorialSeedPayload(
  now: Date | string | number = new Date(),
) {
  const currentDemandSeeds = getHomeEditorialCurrentDemandSeedItems(now);
  const premiereCalendarSeeds = getHomeEditorialSeedItemsByRationale(
    "newOrBack",
    "premiere_calendar",
    now,
  );

  return {
    currentDemandSeeds,
    newOrBackSeeds: [...currentDemandSeeds, ...premiereCalendarSeeds],
    qualitySeeds: getHomeEditorialSeedItems("quality", now),
    quickSeeds: getHomeEditorialSeedItems("quick", now),
  };
}

async function loadHomeCatalogFallback(
  getTmdbList: HomeCatalogAction,
): Promise<HomeCatalogPayload> {
  const load = async (category: string, limit: number) => {
    try {
      return toCatalogArray(await getTmdbList({ category, limit }));
    } catch {
      return [];
    }
  };
  // The batched catalog already failed, so keep the fallback to the
  // above-fold core categories instead of fanning out nine more per-provider
  // requests; provider rooms stay empty until the batched load recovers.
  const [
    risingNow,
    breakoutPremieres,
    criticsChoice,
    quickPicks,
    airingToday,
    trendingDay,
    trendingWeek,
  ] = await Promise.all([
    load("rising_now", HOME_RAIL_POOL_LIMIT),
    load("breakout_premieres", HOME_RAIL_POOL_LIMIT),
    load("critics_choice", HOME_RAIL_POOL_LIMIT),
    load("quick_picks", HOME_RAIL_POOL_LIMIT),
    load("airing_today", 20),
    load("trending_day", HOME_RAIL_POOL_LIMIT),
    load("trending_week", HOME_RAIL_POOL_LIMIT),
  ]);

  return {
    risingNow,
    breakoutPremieres,
    criticsChoice,
    quickPicks,
    airingToday,
    trendingDay,
    trendingWeek,
    providers: {},
    diagnostics: getEmptyHomeCatalogDiagnostics(),
  };
}

async function loadHomeCatalog(
  getHomeCatalog: HomeCatalogAction,
  getTmdbList: HomeCatalogAction,
  signal: AbortSignal,
): Promise<HomeCatalogPayload> {
  if (!shouldUseBatchedHomeCatalog()) {
    return await loadHomeCatalogFallback(getTmdbList);
  }
  try {
    return normalizeHomeCatalogPayload(await getHomeCatalog({}));
  } catch (error) {
    if (signal.aborted) throw error;
    return await loadHomeCatalogFallback(getTmdbList);
  }
}

export function shouldUseBatchedHomeCatalog(
  apiBaseUrl = getApiBaseUrl(),
  currentOrigin =
    typeof window !== "undefined" && window.location
      ? window.location.origin
      : null,
) {
  if (!currentOrigin) {
    return true;
  }

  try {
    const apiOrigin = new URL(apiBaseUrl).origin;
    const webOrigin = new URL(currentOrigin).origin;
    if (apiOrigin === webOrigin) {
      return true;
    }

    // Local web QA often points at the already-deployed production API. Avoid
    // probing new RPC actions there so old backends fall back without console noise.
    return new URL(apiOrigin).hostname !== "plotlist.app";
  } catch {
    return true;
  }
}

export function buildProviderSectionsFromCatalog(
  providers: HomeCatalogPayload["providers"] = {},
  options: {
    includeEditorialSeeds?: boolean;
    now?: Date | string | number;
  } = {},
): ProviderRoom[] {
  const includeEditorialSeeds = options.includeEditorialSeeds ?? true;
  const now = options.now ?? new Date();
  const globalRoomSeen = new Set<string>();
  const rooms: ProviderRoom[] = [];

  PROVIDERS.forEach((provider) => {
    const editorialItems = includeEditorialSeeds
      ? getHomeEditorialProviderSeedItems(provider.category, now)
      : [];
    const editorialKeys = new Set(
      editorialItems
        .map((item) => getHomeShowKey(item))
        .filter((key): key is string => Boolean(key)),
    );
    const rankItems = (
      items: CatalogItem[],
      isEditorialSeed: boolean,
      seedKeys?: Iterable<string>,
    ) =>
      rankHomeShows(
        dedupeHomeCandidates(items)
          .map((item) => getShow(item))
          .filter((item): item is CatalogItem => Boolean(item))
          .map((item) => overlayHomeEditorialSeedSignal(item, now))
          .filter((item) =>
            isReliableProviderRoomCandidate(
              item,
              isEditorialSeed,
              now,
              provider.category,
              provider.candidateProfile,
            ),
          ),
        {
          seedKeys,
          lane: "provider",
          diversityStrength: 0.1,
          preferFresh: true,
          now: getHomeDataGeneratedAt(now),
        },
      );
    const rankedEditorialItems = rankItems(
      editorialItems,
      true,
      editorialKeys,
    );
    const rankedCatalogItems = rankItems(
      toCatalogArray(providers[provider.category])
        .map((item) => getShow(item))
        .filter((item): item is CatalogItem => Boolean(item)),
      false,
    );
    const minimumRoomItems =
      rankedEditorialItems.length >= MIN_EDITORIAL_PROVIDER_ROOM_ITEMS
        ? MIN_EDITORIAL_PROVIDER_ROOM_ITEMS
        : MIN_PROVIDER_ROOM_ITEMS;
    const rankedItems = buildDistinctRailCandidates(
      [
        ...rankedEditorialItems.slice(0, 2),
        ...rankedCatalogItems,
        ...rankedEditorialItems.slice(2),
      ],
      new Set<string>(),
      [],
      minimumRoomItems,
    );
    const roomItems = sortProviderRoomItemsForFreshness(
      pickProviderRoomItemsWithGlobalDiversity(
        rankedItems,
        globalRoomSeen,
        minimumRoomItems,
      ),
      now,
    );

    if (roomItems.length < minimumRoomItems) {
      return;
    }

    rooms.push({
      key: provider.key,
      label: provider.label,
      logoUrl: provider.logoUrl,
      tint: provider.tint,
      items: roomItems,
    });
  });

  return sortProviderRoomsForFreshness(rooms, now);
}

function isRanked(item: AnyShowItem | null | undefined): item is RankedShowItem {
  return Boolean(item && typeof item === "object" && "show" in item);
}

function getShow(item: AnyShowItem | null | undefined): CatalogItem | null {
  if (!item) return null;
  return isRanked(item) ? item.show ?? null : item;
}

function getShowId(item: AnyShowItem | null | undefined) {
  const show = getShow(item);
  return show?._id ?? show?.showId ?? (isRanked(item) ? item._id : undefined);
}

export function getHomeDataItemKey(
  item: AnyShowItem | null | undefined,
  fallback = "show",
) {
  const show = getShow(item);
  return (
    getShowId(item) ??
    (show?.externalSource && show?.externalId
      ? `${show.externalSource}:${show.externalId}`
      : undefined) ??
    show?.externalId ??
    show?.title ??
    fallback
  );
}

function compactCount(count: number) {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}k`;
  }
  return String(count);
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return `${compactCount(count)} ${count === 1 ? singular : plural}`;
}

export function getHomeShowSignal(
  item: AnyShowItem | null | undefined,
  now: Date | string | number = new Date(),
): string | null {
  const show = getShow(item);
  const homeSignal = show?.homeSignal?.trim();
  if (homeSignal) return homeSignal;
  if (show?.releaseDate) {
    const distance = getHomeSignalReleaseDistanceDays(show, now);
    if (distance !== null && distance >= -45 && distance <= 14) {
      const date = new Date(show.releaseDate);
      const label = show.year && date.getUTCFullYear() > show.year ? "Season premiere" : "Premiere";
      const month = MONTHS[date.getUTCMonth()];
      return `${label} ${month} ${date.getUTCDate()}`;
    }
  }
  const editorialSignal = getHomeEditorialSeedItemByTitle(show?.title, now)?.homeSignal?.trim();
  if (editorialSignal) return editorialSignal;
  if (isRanked(item)) {
    if ((item.reviewCount ?? 0) > 0)
      return pluralize(item.reviewCount ?? 0, "review");
    if ((item.logCount ?? 0) > 0) return pluralize(item.logCount ?? 0, "watch");
    if ((item.statusCount ?? 0) > 0)
      return pluralize(item.statusCount ?? 0, "save");
  }
  // TMDB scores are never surfaced as user-facing signals; ratings shown in
  // the app come from IMDb on the show screen.
  if (typeof show?.tmdbPopularity === "number" && show.tmdbPopularity > 0) {
    return "Trending";
  }
  return null;
}

function getGenreLabel(show: CatalogItem | null) {
  const firstGenre = Array.isArray(show?.genreIds) ? show?.genreIds[0] : undefined;
  return firstGenre ? GENRE_LABELS[firstGenre] ?? null : null;
}

function getSuppressedHomeTitleKey(title: string | null | undefined) {
  return title?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
}

function isEditorialCandidate(show: CatalogItem | null | undefined) {
  if (!show?.title || !show.posterUrl) return false;
  if (SUPPRESSED_HOME_TITLE_KEYS.has(getSuppressedHomeTitleKey(show.title))) {
    return false;
  }
  return !(show.genreIds ?? []).some((genreId) => NOISY_TV_GENRE_IDS.has(genreId));
}

function isRecentEnough(show: CatalogItem | null | undefined, oldestYear: number) {
  return Boolean(show?.year && show.year >= oldestYear);
}

function isRecentEnoughForWindow(
  show: CatalogItem | null | undefined,
  now: Date | string | number | undefined,
  yearWindow: number,
) {
  return isRecentEnough(show, getHomeReferenceYear(now) - yearWindow);
}

function isLeadCandidate(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  return isEditorialCandidate(show) && isRecentEnoughForWindow(show, now, 7);
}

function hasQualitySignal(
  show: CatalogItem | null | undefined,
  minAverage: number,
  minVotes = 50,
) {
  return Boolean(
    typeof show?.tmdbVoteAverage === "number" &&
      show.tmdbVoteAverage >= minAverage &&
      typeof show.tmdbVoteCount === "number" &&
      show.tmdbVoteCount >= minVotes,
  );
}

function hasFreshHomeSignal(show: CatalogItem | null | undefined) {
  return Boolean(show?.homeSignal?.trim());
}

function overlayHomeEditorialSeedSignal(
  show: CatalogItem,
  now?: Date | string | number,
): CatalogItem {
  const seed = getHomeEditorialSeedItemByTitle(show.title, now);
  // A chart entry for one series must not label a remake of the same name.
  if (!seed || (show.externalId && String(show.externalId) !== seed.externalId) ||
      (show.year && show.year !== seed.year)) return show;

  return {
    ...seed,
    ...show,
    genreIds: show.genreIds?.length ? show.genreIds : seed.genreIds,
    posterUrl: show.posterUrl ?? seed.posterUrl,
    backdropUrl: show.backdropUrl ?? seed.backdropUrl,
    overview: show.overview ?? seed.overview,
    homeSignal: show.homeSignal?.trim() ? show.homeSignal : seed.homeSignal,
    editorialTier: show.editorialTier ?? seed.editorialTier,
    tmdbPopularity: show.tmdbPopularity ?? seed.tmdbPopularity,
    tmdbVoteAverage: show.tmdbVoteAverage ?? seed.tmdbVoteAverage,
    tmdbVoteCount: show.tmdbVoteCount ?? seed.tmdbVoteCount,
  };
}

function isVerifiedCurrentEditorialSeed(show: CatalogItem | null | undefined) {
  return show?.editorialTier === "verified_current" && hasFreshHomeSignal(show);
}

function hasVerifiedCurrentFloor(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  return Boolean(
    isVerifiedCurrentEditorialSeed(show) &&
      (Boolean(
        show &&
          isHomeReleaseWindowNear(show, {
            now,
            maxPastDays: 7,
            maxFutureDays: 14,
          }),
      ) ||
        hasQualitySignal(show, 6.5, 20) ||
        hasPopularitySignal(show, 5)),
  );
}

function hasPopularitySignal(
  show: CatalogItem | null | undefined,
  minPopularity: number,
) {
  return Boolean(
    typeof show?.tmdbPopularity === "number" &&
      show.tmdbPopularity >= minPopularity,
  );
}

function isReliableHeatCandidate(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  if (!isEditorialCandidate(show) || !show) return false;
  if (!isRecentEnoughForWindow(show, now, 7) && !isHomeReleaseWindowNear(show, { now, maxPastDays: 30 })) {
    return false;
  }
  if (!isAvailableForHomeNow(show, now)) {
    return false;
  }
  if (hasVerifiedCurrentFloor(show, now)) {
    return true;
  }
  if (hasFreshHomeSignal(show)) {
    return hasQualitySignal(show, 7, 40);
  }
  if (isRecentEnoughForWindow(show, now, 1)) {
    return hasQualitySignal(show, 7.2, 75) && hasPopularitySignal(show, 20);
  }
  return hasQualitySignal(show, 7.35, 150) && hasPopularitySignal(show, 30);
}

function isReliableProviderRoomCandidate(
  show: CatalogItem | null | undefined,
  isEditorialSeed = false,
  now?: Date | string | number,
  providerKey?: HomeEditorialProviderKey,
  candidateProfile?: ProviderConfig["candidateProfile"],
) {
  if (!isEditorialCandidate(show)) {
    return false;
  }
  const editorialPlatform = getHomeEditorialPlatformKeyByTitle(show?.title, now);
  if (editorialPlatform && providerKey && editorialPlatform !== providerKey) {
    return false;
  }
  if (hasVerifiedCurrentFloor(show, now)) {
    return true;
  }
  if (hasFreshHomeSignal(show)) {
    return hasQualitySignal(show, 7, 40);
  }
  if (isEditorialSeed) {
    return hasQualitySignal(show, 7, 40);
  }
  if (!isRecentEnoughForWindow(show, now, 6)) {
    return false;
  }
  if (
    candidateProfile === "niche" &&
    isRecentEnoughForWindow(show, now, 7)
  ) {
    return hasQualitySignal(show, 7.4, 100);
  }
  if (isRecentEnoughForWindow(show, now, 1)) {
    return hasQualitySignal(show, 7.2, 150) && hasPopularitySignal(show, 20);
  }
  return hasQualitySignal(show, 7.3, 150) && hasPopularitySignal(show, 25);
}

function isFreshOrReturningCandidate(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  if (!isEditorialCandidate(show)) return false;
  if (isRecentEnoughForWindow(show, now, 1)) return true;
  return hasFreshHomeSignal(show) && hasQualitySignal(show, 7.2, 100);
}

function isFreshRailCandidate(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  if (!show) return false;
  if (show.releaseDate) {
    const days = getHomeSignalReleaseDistanceDays(show, now);
    return isEditorialCandidate(show) && days !== null && days >= -90 && days <= 14;
  }
  if (show.year && show.year > getHomeReferenceYear(now)) return false;
  if (!isFreshOrReturningCandidate(show, now)) return false;
  if (hasFreshHomeSignal(show) && !hasReleaseWindowHomeSignal(show)) {
    return false;
  }
  return true;
}

function isReliableQualityCandidate(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  return Boolean(
    isEditorialCandidate(show) &&
      isAvailableForHomeNow(show, now) &&
      isRecentEnoughForWindow(show, now, 4) &&
      hasQualitySignal(show, 7.6, 75),
  );
}

function keepRailIfSubstantial<T>(items: T[]) {
  return items.length >= MIN_POSTER_RAIL_ITEMS ? items : [];
}

export function getHomeTitleDiversityKey(title: string | null | undefined) {
  const normalized = title?.trim().toLowerCase().replace(/\s+/g, " ");
  return normalized ? `title:${normalized}` : null;
}

function getCatalogDiversityKeys(item: CatalogItem) {
  return [
    getHomeShowKey(item),
    getHomeTitleDiversityKey(item.title),
  ].filter((key): key is string => Boolean(key));
}

function createHeroSeenSet(slides: HeroSlide[]) {
  const seen = new Set<string>();
  slides.forEach((slide) => {
    seen.add(slide.key);
    const titleKey = getHomeTitleDiversityKey(slide.title);
    if (titleKey) seen.add(titleKey);
  });
  return seen;
}

function createRailSeenSet(items: SignatureRailItem[]) {
  const seen = new Set<string>();
  items.forEach((item) => {
    seen.add(item.key);
    const titleKey = getHomeTitleDiversityKey(item.title);
    if (titleKey) seen.add(titleKey);
  });
  return seen;
}

function appendDistinctRailItems(
  primary: SignatureRailItem[],
  fallback: SignatureRailItem[],
) {
  const seen = new Set<string>();
  const out: SignatureRailItem[] = [];
  const add = (item: SignatureRailItem) => {
    const keys = getHomeRailIdentityKeys(item);
    if (keys.some((key) => seen.has(key))) return;
    keys.forEach((key) => seen.add(key));
    out.push(item);
  };
  primary.forEach(add);
  fallback.forEach(add);
  return out;
}

export function appendFreshEditorialTopUpRailItems(
  primary: SignatureRailItem[],
  editorialCandidates: AnyShowItem[],
  now?: Date | string | number,
) {
  const editorialTopUp = editorialCandidates
    .filter((candidate) => {
      const catalog = toCatalog(candidate);
      return Boolean(catalog && hasReleaseWindowHomeSignal(catalog));
    })
    .map((catalog) => toRailItem(catalog, now))
    .filter((item): item is SignatureRailItem => Boolean(item));

  return sortFreshRailItemsByReleaseProximity(
    appendDistinctRailItems(primary, editorialTopUp),
    now,
  );
}

function hasUndatedLiveHeatSignal(show: CatalogItem | null | undefined) {
  const signal = show?.homeSignal?.trim();
  return Boolean(
    signal &&
      hasReleaseWindowHomeSignal(show ?? {}) &&
      getHomeSignalReleaseDistanceDays(show) === null &&
      LIVE_HEAT_SIGNAL_PATTERN.test(signal),
  );
}

function isAvailableForHomeNow(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  if (show?.releaseDate) return (getHomeSignalReleaseDistanceDays(show, now) ?? 0) <= 0;
  if (show?.year && show.year > getHomeReferenceYear(now)) return false;
  if (!hasFreshHomeSignal(show)) return true;
  if (hasChartOnlyHomeSignal(show ?? {}) || hasUndatedLiveHeatSignal(show)) {
    return true;
  }
  if (!hasReleaseWindowHomeSignal(show ?? {})) return true;
  const distance = getHomeSignalReleaseDistanceDays(show, now);
  return distance === null || distance <= 0;
}

function getHeatSignalScore(show: CatalogItem, now?: Date | string | number) {
  const demandBoost = Math.min(
    120,
    Math.floor(getHomeEditorialDemandConfidenceScore(show.title, now ?? Date.now()) / 2),
  );
  if (hasUndatedLiveHeatSignal(show)) return 140 + demandBoost;
  if (isHomeReleaseWindowNear(show, { now, maxPastDays: 7, maxFutureDays: 14 })) {
    const distance = getHomeSignalReleaseDistanceDays(show, now) ?? 0;
    return 120 - Math.abs(distance) * 4 + demandBoost;
  }
  if (hasChartOnlyHomeSignal(show)) return 84 + demandBoost;
  const distance = getHomeSignalReleaseDistanceDays(show, now);
  if (distance !== null) {
    return (
      (demandBoost >= 80 ? 92 : 48 - Math.min(40, Math.abs(distance))) +
      demandBoost
    );
  }
  return hasFreshHomeSignal(show) ? 70 + demandBoost : demandBoost;
}

function sortHeatCurrentSignals<T extends CatalogItem>(
  items: T[],
  now?: Date | string | number,
) {
  return items
    .map((item, index) => ({
      item,
      index,
      score: getHeatSignalScore(item, now),
    }))
    .sort((left, right) => {
      const scoreDelta = right.score - left.score;
      if (scoreDelta !== 0) return scoreDelta;
      const homeScoreDelta =
        ((right.item as CatalogItem & { homeScore?: number }).homeScore ?? 0) -
        ((left.item as CatalogItem & { homeScore?: number }).homeScore ?? 0);
      if (homeScoreDelta !== 0) return homeScoreDelta;
      return left.index - right.index;
    })
    .map(({ item }) => item);
}

export function preferDistinctWhenSubstantial<T extends CatalogItem>(
  items: T[],
  seen: Set<string>,
) {
  const distinct: T[] = [];
  const repeats: T[] = [];
  items.forEach((item) => {
    if (getCatalogDiversityKeys(item).some((key) => seen.has(key))) {
      repeats.push(item);
    } else {
      distinct.push(item);
    }
  });
  if (distinct.length >= MIN_POSTER_RAIL_ITEMS) {
    return distinct;
  }
  return [...distinct, ...repeats];
}

export function buildDistinctRailCandidates<T extends CatalogItem>(
  primaryItems: T[],
  seen: Set<string>,
  fallbackItems: T[] = [],
  minimum = MIN_POSTER_RAIL_ITEMS,
) {
  const picked: T[] = [];
  const pickedKeys = new Set<string>();
  const tryPick = (item: T) => {
    const keys = getCatalogDiversityKeys(item);
    if (keys.some((key) => seen.has(key) || pickedKeys.has(key))) {
      return;
    }
    keys.forEach((key) => pickedKeys.add(key));
    picked.push(item);
  };

  primaryItems.forEach(tryPick);
  fallbackItems.forEach(tryPick);
  return picked.length >= minimum ? picked : [];
}

// Soft dedupe inside a rail's own pool: candidates already shown by an
// earlier rail are kept behind the distinct ones instead of dropped, so the
// surface (app/(tabs)/home.tsx) can decide whether a repeat is needed to
// keep the rail at its distinct floor. Below `distinctFloor` distinct picks
// the repeats stay in the pool; at or above it they are dropped.
export function buildDistinctOrDemotedRailCandidates<T extends CatalogItem>(
  primaryItems: T[],
  seen: Set<string>,
  fallbackItems: T[] = [],
  minimum = MIN_POSTER_RAIL_ITEMS,
  distinctFloor = minimum,
) {
  const picked: T[] = [];
  const repeats: T[] = [];
  const pickedKeys = new Set<string>();
  const tryBucket = (item: T) => {
    const keys = getCatalogDiversityKeys(item);
    if (keys.some((key) => pickedKeys.has(key))) return;
    keys.forEach((key) => pickedKeys.add(key));
    if (keys.some((key) => seen.has(key))) {
      repeats.push(item);
      return;
    }
    picked.push(item);
  };

  primaryItems.forEach(tryBucket);
  fallbackItems.forEach(tryBucket);

  if (picked.length >= Math.max(minimum, distinctFloor)) {
    return picked;
  }
  return [...picked, ...repeats].length >= minimum
    ? [...picked, ...repeats]
    : [];
}

function pickProviderRoomItemsWithGlobalDiversity<T extends CatalogItem>(
  items: T[],
  globalSeen: Set<string>,
  minimum = MIN_PROVIDER_ROOM_ITEMS,
) {
  const localSeen = new Set<string>();
  const globallyDistinct: T[] = [];
  const globalRepeats: T[] = [];

  items.forEach((item) => {
    const keys = getCatalogDiversityKeys(item);
    if (keys.some((key) => localSeen.has(key))) return;
    keys.forEach((key) => localSeen.add(key));
    if (keys.some((key) => globalSeen.has(key))) {
      globalRepeats.push(item);
      return;
    }
    globallyDistinct.push(item);
  });

  const picked =
    globallyDistinct.length >= minimum
      ? globallyDistinct
      : [
          ...globallyDistinct,
          ...globalRepeats.slice(0, minimum - globallyDistinct.length),
        ];
  if (picked.length < minimum) {
    return [];
  }

  picked.forEach((item) => {
    getCatalogDiversityKeys(item).forEach((key) => globalSeen.add(key));
  });
  return picked;
}

function toCatalogCandidates(
  items: AnyShowItem[],
  predicate: (show: CatalogItem) => boolean,
) {
  return dedupeHomeCandidates(items)
    .map((item) => getShow(item))
    .filter((item): item is CatalogItem => {
      if (!item) return false;
      return predicate(item);
    });
}

// Fuse independent evidence by title. Agreement across charts counts,
// duplicate rows within one source do not. Popularity backfills from the
// community endpoint have zero activity and cannot outrank a real spike.
function mergeHomeTrends(sources: AnyShowItem[][]) {
  const pool = new Map<string, CatalogItem>();
  sources.forEach((source, channel) => {
    const seen = new Set<string>();
    source.forEach((item, index) => {
      const show = getShow(item);
      if (!show?.posterUrl) return;
      const id = show.externalId != null
        ? `${show.externalSource ?? "tmdb"}:${show.externalId}` : getHomeDataItemKey(item);
      if (seen.has(id)) return;
      seen.add(id);
      const rank = show.trendRank ?? (isRanked(item) ? item.rank : undefined) ?? index + 1;
      let weight = [0.76, 0.76, 0.46, 0.39][channel];
      if (channel === 0 && isRanked(item)) {
        const active = (item.reviewCount ?? 0) + (item.logCount ?? 0) + (item.statusCount ?? 0);
        weight = active ? 0.35 + 0.6 * (1 - Math.exp(-(item.score ?? 0) / 10)) : 0.08;
      }
      const evidence = weight / (1 + Math.max(0, rank - 1) / 10);
      const previous = pool.get(id);
      pool.set(id, {
        ...show,
        ...previous,
        releaseDate: previous?.releaseDate ?? show.releaseDate,
        momentum: 1 - (1 - (previous?.momentum ?? 0)) * (1 - evidence),
      });
    });
  });
  return Array.from(pool.values());
}

export function buildHeatRailCandidates(args: {
  trending: AnyShowItem[];
  dailyTrending: AnyShowItem[];
  rising: AnyShowItem[];
  weeklyTrending: AnyShowItem[];
  curatedDemand: AnyShowItem[];
  heroSlides: HeroSlide[];
  forYou: SignatureRailItem[];
  now?: Date | string | number;
}) {
  const rankingNow = getHomeDataGeneratedAt(args.now);
  const heroSeen = createHeroSeenSet(args.heroSlides);
  const softSeen = createRailSeenSet(args.forYou);
  const source = mergeHomeTrends([args.trending, args.dailyTrending, args.rising, args.weeklyTrending]);
  const ranked = rankHomeShows(
    toCatalogCandidates(source, (item) => isReliableHeatCandidate(item, args.now)),
    { diversityStrength: 0.08, lane: "heat", now: rankingNow },
  );
  const candidates = ranked
    .filter((item) => getCatalogDiversityKeys(item).every((key) => !heroSeen.has(key)));
  const curatedDemand = rankHomeShows(
    toCatalogCandidates(args.curatedDemand, (item) =>
      isFreshOrReturningCandidate(item, args.now) &&
      isAvailableForHomeNow(item, args.now),
    ).filter((item) => getCatalogDiversityKeys(item).every((key) => !heroSeen.has(key))),
    { diversityStrength: 0.1, lane: "heat", now: rankingNow },
  );
  const currentSignals = sortHeatCurrentSignals(
    curatedDemand.filter((item) => hasFreshHomeSignal(item)),
    args.now,
  );
  const quieterDemand = curatedDemand.filter((item) => !hasFreshHomeSignal(item));
  const wovenCandidates = [
    ...currentSignals,
    ...candidates.slice(0, 2),
    ...quieterDemand.slice(0, 1),
    ...candidates.slice(2),
  ];
  return buildDistinctOrDemotedRailCandidates(
    wovenCandidates,
    softSeen,
    quieterDemand.slice(1),
    MIN_POSTER_RAIL_ITEMS,
    HOME_RAIL_DISTINCT_FLOOR,
  ).slice(0, HOME_RAIL_POOL_LIMIT);
}

export function buildFreshRailCandidates(args: {
  curatedNewOrBack: AnyShowItem[];
  premieres: AnyShowItem[];
  airing: AnyShowItem[];
  rising: AnyShowItem[];
  weeklyTrending: AnyShowItem[];
  trending: AnyShowItem[];
  forYou: SignatureRailItem[];
  heroSlides: HeroSlide[];
  now?: Date | string | number;
}) {
  const rankingNow = getHomeDataGeneratedAt(args.now);
  const heroSeen = createHeroSeenSet(args.heroSlides);
  const softSeen = createRailSeenSet(args.forYou);
  const primary = toCatalogCandidates(
    [
      ...args.curatedNewOrBack,
      ...args.premieres,
      ...args.airing,
    ],
    (item) => isFreshRailCandidate(item, args.now),
  );
  const fallback = toCatalogCandidates(
    [
      ...args.premieres,
      ...args.airing,
      ...args.rising,
      ...args.weeklyTrending,
      ...args.curatedNewOrBack,
      ...args.trending,
    ],
    (item) =>
      isFreshRailCandidate(item, args.now) &&
      hasQualitySignal(item, 7.1, 25),
  );
  const buildItems = (source: CatalogItem[]) =>
    {
      const ranked = rankHomeShows(source, {
        diversityStrength: 0.08,
        lane: "fresh",
        now: rankingNow,
      });
      const distinctFromHero = ranked.filter((item) =>
        getCatalogDiversityKeys(item).every((key) => !heroSeen.has(key)),
      );
      return sortFreshRailItemsByReleaseProximity(
        buildDistinctOrDemotedRailCandidates(
          distinctFromHero.length >= MIN_POSTER_RAIL_ITEMS ? distinctFromHero : ranked,
          softSeen,
          [],
          MIN_POSTER_RAIL_ITEMS,
          HOME_RAIL_DISTINCT_FLOOR,
        ),
        args.now,
      ).slice(0, HOME_RAIL_POOL_LIMIT);
    };
  const primaryItems = buildItems(primary);
  const useFallback = shouldLoadEditorialSeedRail({
    primaryCount: primary.length,
    categoryRaw: args.premieres,
    genericSources: [args.rising, args.weeklyTrending],
  });
  if (!useFallback && primaryItems.length >= MIN_POSTER_RAIL_ITEMS) {
    return primaryItems;
  }
  const fallbackItems = buildItems(fallback);
  return keepRailIfSubstantial(
    fallbackItems.length >= MIN_POSTER_RAIL_ITEMS ? fallbackItems : primaryItems,
  );
}

export function buildForYouRailCandidates(args: {
  forYou: AnyShowItem[];
  fallback: AnyShowItem[];
  heroSlides: HeroSlide[];
  availableIds?: ReadonlySet<string>;
  now?: Date | string | number;
}) {
  const now = getHomeDataGeneratedAt(args.now);
  const seen = createHeroSeenSet(args.heroSlides);
  const eligible = (item: CatalogItem) =>
    isEditorialCandidate(item) && isAvailableForHomeNow(item, now) &&
    (isRecentEnoughForWindow(item, now, 7) || Boolean(item.personalRank)) &&
    getCatalogDiversityKeys(item).every((key) => !seen.has(key));
  const recommendations = args.forYou.flatMap((item) => {
    const show = getShow(item);
    if (!show) return [];
    return [isRanked(item) && item.rank ? { ...show, personalRank: item.rank } : show];
  });
  const personal = rankHomeShows(
    dedupeHomeCandidates(recommendations).filter((item) => eligible(item) && !hasChartOnlyHomeSignal(item)),
    { lane: "personal", availableIds: args.availableIds, now, diversityStrength: 0.045, limit: HOME_RAIL_POOL_LIMIT },
  );
  // Server-ranked results have already excluded the viewer's history.
  // A generic top-up could put a dropped show straight back into For You.
  if (recommendations.some((item) => item.personalRank) || personal.length >= MIN_POSTER_RAIL_ITEMS) {
    return personal;
  }
  const fallback = rankHomeShows(
    toCatalogCandidates(args.fallback, eligible),
    { lane: "discovery", availableIds: args.availableIds, now, diversityStrength: 0.12 },
  );
  const preferred = dedupeHomeCandidates([...personal, ...fallback.filter((item) => !hasChartOnlyHomeSignal(item))]);
  if (preferred.length >= MIN_POSTER_RAIL_ITEMS) return preferred.slice(0, HOME_RAIL_POOL_LIMIT);
  return dedupeHomeCandidates([...preferred, ...fallback, ...recommendations.filter(eligible)]).slice(0, HOME_RAIL_POOL_LIMIT);
}

export function buildQualityRailCandidates(args: {
  critics: AnyShowItem[];
  qualitySeeds: AnyShowItem[];
  weeklyTrending: AnyShowItem[];
  rising: AnyShowItem[];
  premieres: AnyShowItem[];
  trending: AnyShowItem[];
  forYouRaw: AnyShowItem[];
  heroSlides: HeroSlide[];
  seenRails: SignatureRailItem[];
  now?: Date | string | number;
}) {
  const rankingNow = getHomeDataGeneratedAt(args.now);
  const heroSeen = createHeroSeenSet(args.heroSlides);
  const softSeen = createRailSeenSet(args.seenRails);
  const buildItems = (
    source: CatalogItem[],
    fallbackSource: CatalogItem[] = [],
  ) =>
    buildDistinctOrDemotedRailCandidates(
      rankHomeShows(source, {
        diversityStrength: 0.07,
        lane: "critics",
        now: rankingNow,
      }).filter((item) => getCatalogDiversityKeys(item).every((key) => !heroSeen.has(key))),
      softSeen,
      rankHomeShows(fallbackSource, {
        diversityStrength: 0.07,
        lane: "critics",
        now: rankingNow,
      }).filter((item) => getCatalogDiversityKeys(item).every((key) => !heroSeen.has(key))),
      MIN_POSTER_RAIL_ITEMS,
      HOME_RAIL_DISTINCT_FLOOR,
    ).slice(0, HOME_RAIL_POOL_LIMIT);

  const primary = toCatalogCandidates(
    [
      ...args.critics,
      ...args.weeklyTrending,
    ],
    (item) =>
      isEditorialCandidate(item) &&
      isAvailableForHomeNow(item, args.now) &&
      isRecentEnoughForWindow(item, args.now, 2) &&
      hasQualitySignal(item, 7.6, 75),
  );
  const qualityFallback = toCatalogCandidates(
    [
      ...args.qualitySeeds,
      ...args.critics,
    ],
    (item) => isReliableQualityCandidate(item, args.now),
  );
  const broadFallback = toCatalogCandidates(
    [
      ...args.weeklyTrending,
      ...args.rising,
      ...args.premieres,
      ...args.trending,
      ...args.forYouRaw,
    ],
    (item) => isReliableQualityCandidate(item, args.now),
  );
  const primaryItems = buildItems(primary);
  const useFallback = shouldLoadEditorialSeedRail({
    primaryCount: primary.length,
    categoryRaw: args.critics,
    genericSources: [args.rising, args.weeklyTrending],
  });
  if (!useFallback && primaryItems.length >= MIN_POSTER_RAIL_ITEMS) {
    return primaryItems;
  }
  const fallbackItems = buildItems(qualityFallback, broadFallback);
  return keepRailIfSubstantial(
    fallbackItems.length >= MIN_POSTER_RAIL_ITEMS ? fallbackItems : primaryItems,
  );
}

export function toRailItem(
  item: AnyShowItem,
  now?: Date | string | number,
): SignatureRailItem | null {
  const show = getShow(item);
  if (!show) return null;
  const rank = isRanked(item) ? item.rank ?? null : null;
  return {
    key: String(getHomeDataItemKey(item)),
    title: show.title,
    posterUrl: show.posterUrl ?? null,
    backdropUrl: show.backdropUrl ?? null,
    overview: show.overview ?? null,
    year: show.year ?? null,
    genreLabel: getGenreLabel(show),
    signal: getHomeShowSignal(item, now),
    personalRank: show.personalRank,
    homeScore: show.homeScore,
    releaseDate: show.releaseDate,
    rank,
  };
}

export function toCatalog(item: AnyShowItem | null | undefined): CatalogItem | null {
  return getShow(item);
}

export function buildQuickRailItems(args: {
  quickRaw: AnyShowItem[];
  quickSeedRaw: AnyShowItem[];
  risingRaw: AnyShowItem[];
  tmdbTrendingRaw: AnyShowItem[];
  heroSlides: HeroSlide[];
  forYou: SignatureRailItem[];
  heat: SignatureRailItem[];
  fresh: SignatureRailItem[];
  critics: SignatureRailItem[];
  now?: Date | string | number;
}) {
  const rankingNow = getHomeDataGeneratedAt(args.now);
  const heroSeen = createHeroSeenSet(args.heroSlides);
  const softSeen = new Set([
    ...createRailSeenSet(args.forYou),
    ...createRailSeenSet(args.heat),
    ...createRailSeenSet(args.fresh),
    ...createRailSeenSet(args.critics),
  ]);
  const primary = toCatalogCandidates(
    args.quickRaw,
    (item) =>
      isEditorialCandidate(item) &&
      (!item.runtimeMinutes || item.runtimeMinutes <= 42) &&
      isAvailableForHomeNow(item, rankingNow) &&
      isRecentEnoughForWindow(item, args.now, 5) &&
      hasQualitySignal(item, 7.1, 50),
  );
  const fallback = toCatalogCandidates(
    [...args.quickSeedRaw, ...args.quickRaw],
    (item) =>
      isEditorialCandidate(item) &&
      (!item.runtimeMinutes || item.runtimeMinutes <= 42) &&
      isAvailableForHomeNow(item, rankingNow) &&
      isRecentEnoughForWindow(item, args.now, 5) &&
      hasQualitySignal(item, 7, 50),
  );
  const buildItems = (source: CatalogItem[]) =>
    buildDistinctOrDemotedRailCandidates(
      rankHomeShows(source, {
        diversityStrength: 0.12,
        lane: "quick",
        now: rankingNow,
      })
        .filter((item) => getCatalogDiversityKeys(item).every((key) => !heroSeen.has(key))),
      softSeen,
      [],
      MIN_POSTER_RAIL_ITEMS,
      HOME_RAIL_DISTINCT_FLOOR,
    )
      .map((catalog) => toRailItem(catalog as AnyShowItem, args.now))
      .filter((item): item is SignatureRailItem => Boolean(item))
      .slice(0, HOME_RAIL_POOL_LIMIT);
  const primaryItems = buildItems(primary);
  const useFallback = shouldLoadEditorialSeedRail({
    primaryCount: primary.length,
    categoryRaw: args.quickRaw,
    genericSources: [args.risingRaw, args.tmdbTrendingRaw],
  });
  if (!useFallback && primaryItems.length >= MIN_POSTER_RAIL_ITEMS) {
    return primaryItems;
  }
  const fallbackItems = buildItems(fallback);
  return keepRailIfSubstantial(
    fallbackItems.length >= MIN_POSTER_RAIL_ITEMS ? fallbackItems : primaryItems,
  );
}

export function dedupeHomeCandidates<T extends AnyShowItem>(items: T[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const show = getShow(item);
    if (!show?.title) return false;
    const key = getHomeDataItemKey(item);
    const titleKey = getHomeTitleDiversityKey(show.title);
    const identityKeys = [key, titleKey].filter((value): value is string => Boolean(value));
    if (identityKeys.length === 0) return true;
    if (identityKeys.some((value) => seen.has(value))) return false;
    identityKeys.forEach((value) => seen.add(value));
    return true;
  });
}

function isFirstImpressionCandidate(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  if (!isLeadCandidate(show, now)) return false;
  if (hasFreshHomeSignal(show) && hasQualitySignal(show, 7.2, 100)) {
    return true;
  }
  if (isRecentEnoughForWindow(show, now, 1)) {
    return hasQualitySignal(show, 7.6, 400);
  }
  return isRecentEnoughForWindow(show, now, 4) && hasQualitySignal(show, 8, 500);
}

function isHeroCarouselCandidate(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  if (!isLeadCandidate(show, now)) return false;
  if (hasFreshHomeSignal(show)) return true;
  if (isRecentEnoughForWindow(show, now, 1)) {
    return hasQualitySignal(show, 7.2, 75) || hasPopularitySignal(show, 20);
  }
  return false;
}

function getHeroReleaseRecencyScore(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  if (!show || !hasReleaseWindowHomeSignal(show)) return Number.NEGATIVE_INFINITY;
  const distance = getHomeSignalReleaseDistanceDays(show, now);
  if (distance === null) return 20;
  if (distance >= -3 && distance <= 14) {
    return 100 - Math.abs(distance) * 4;
  }
  if (distance >= -14 && distance < -3) {
    return 56 - Math.abs(distance);
  }
  if (distance > 14 && distance <= 45) {
    return 42 - distance * 0.5;
  }
  return 0 - Math.abs(distance);
}

function getHeroCurrentDemandLeadScore(
  show: CatalogItem | null | undefined,
  now?: Date | string | number,
) {
  if (!show) return Number.NEGATIVE_INFINITY;
  const releaseScore = getHeroReleaseRecencyScore(show, now);
  if (!Number.isFinite(releaseScore)) return releaseScore;
  const demandScore = Math.min(
    60,
    getHomeEditorialDemandConfidenceScore(show.title, now ?? Date.now()) / 4,
  );
  const dailyChartRank = getHomeEditorialDailyChartRank(show.title, now ?? Date.now());
  const dailyChartLeadScore =
    dailyChartRank === null ? 0 : Math.max(0, 14 - dailyChartRank);
  return releaseScore + demandScore + dailyChartLeadScore;
}

function getHeroDailyChartReason(
  title: string | null | undefined,
  signal: string | null | undefined,
  now: Date | string | number,
) {
  const rank = getHomeEditorialDailyChartRank(title, now);
  if (rank === null) return null;
  if (signal?.trim().toLowerCase() === `justwatch #${rank}`) return null;
  return `JustWatch #${rank} today`;
}

function pickFreshHeroLead(
  rankedPremieres: Array<CatalogItem & { homeScore?: number }>,
  now?: Date | string | number,
) {
  const releaseWindowCandidates = rankedPremieres
    .filter(
      (item) =>
        Boolean(item.backdropUrl) &&
        hasReleaseWindowHomeSignal(item) &&
        isHeroCarouselCandidate(item, now),
    )
    .map((item, index) => ({
      item,
      index,
      score: getHeroCurrentDemandLeadScore(item, now),
    }))
    .sort((left, right) => {
      const recencyDelta = right.score - left.score;
      if (recencyDelta !== 0) return recencyDelta;
      const homeScoreDelta =
        (right.item.homeScore ?? 0) - (left.item.homeScore ?? 0);
      if (homeScoreDelta !== 0) return homeScoreDelta;
      return left.index - right.index;
    })
    .map(({ item }) => item);

  return (
    releaseWindowCandidates[0] ??
    rankedPremieres.find(
      (item) =>
        Boolean(item?.backdropUrl) && isFirstImpressionCandidate(item, now),
    ) ??
    rankedPremieres.find(
      (item) => Boolean(item?.backdropUrl) && isHeroCarouselCandidate(item, now),
    )
  );
}

export function buildHeroSlides(args: {
  trending: AnyShowItem[];
  forYou: AnyShowItem[];
  premieres: CatalogItem[];
  airing: CatalogItem[];
  now?: Date | string | number;
  /** Candidate pool size; the surface rotates a 5-slide window over it. */
  limit?: number;
}): HeroSlide[] {
  const slideLimit = args.limit ?? 5;
  const rankingNow = getHomeDataGeneratedAt(args.now);
  const seen = new Set<string>();
  const out: HeroSlide[] = [];

  const tryAdd = (item: AnyShowItem | undefined, eyebrow: HeroSlide["eyebrow"], reason?: string) => {
    if (!item) return;
    const show = getShow(item);
    if (!show) return;
    if (!show.backdropUrl && !show.posterUrl) return;
    const key = String(getHomeDataItemKey(item));
    const identityKeys = [key, getHomeTitleDiversityKey(show.title)].filter(
      (value): value is string => Boolean(value),
    );
    if (identityKeys.some((value) => seen.has(value))) return;
    identityKeys.forEach((value) => seen.add(value));
    const signal = getHomeShowSignal(item, args.now);
    out.push({
      key,
      showId: getShowId(item) ?? null,
      externalSource: show.externalSource ?? null,
      externalId: show.externalId ?? null,
      title: show.title,
      overview: show.overview ?? null,
      backdropUrl: show.backdropUrl ?? null,
      posterUrl: show.posterUrl ?? null,
      year: show.year ?? null,
      genreIds: show.genreIds ?? null,
      signal,
      eyebrow: eyebrow === "trending" && hasFreshHomeSignal(show) ? "current" : eyebrow,
      reason: reason ?? getHeroDailyChartReason(show.title, signal, rankingNow),
    });
  };

  const rankedForYou = rankHomeShows(
    args.forYou
      .map((item) => getShow(item))
      .filter((item): item is CatalogItem => isLeadCandidate(item, args.now)),
    {
      now: rankingNow,
      diversityStrength: 0.12,
      lane: "hero",
    },
  );
  const rankedPremieres = rankHomeShows(
    args.premieres.filter((item) => isEditorialCandidate(item)),
    { diversityStrength: 0.1, lane: "hero", now: rankingNow },
  );
  const rankedAiring = rankHomeShows(
    args.airing.filter(
      (item) =>
        isEditorialCandidate(item) && isRecentEnoughForWindow(item, args.now, 4),
    ),
    { diversityStrength: 0.1, lane: "hero", now: rankingNow },
  );
  const rankedTrending = rankHomeShows(
    args.trending
      .map((item) => getShow(item))
      .filter((item): item is CatalogItem => isLeadCandidate(item, args.now)),
    { diversityStrength: 0.1, lane: "hero", now: rankingNow },
  );

  const personalizedLead = args.forYou.find((item) => {
    const show = getShow(item);
    return (
      show &&
      rankedForYou.some((ranked) => getHomeShowKey(ranked) === getHomeShowKey(show)) &&
      (show.backdropUrl || show.posterUrl) &&
      isLeadCandidate(show, args.now) &&
      (typeof show.tmdbVoteAverage !== "number" || show.tmdbVoteAverage >= 6.5)
    );
  });

  const freshLead = pickFreshHeroLead(rankedPremieres, args.now);
  const rankedForYouHero = rankedForYou.find(
    (item) => Boolean(item?.backdropUrl) && isHeroCarouselCandidate(item, args.now),
  );
  const personalizedHero = isHeroCarouselCandidate(getShow(personalizedLead), args.now)
    ? personalizedLead
    : rankedForYouHero;
  const personalizedHeroShow = getShow(personalizedHero);
  const freshLeadHasReleaseWindow = Boolean(
    freshLead && hasReleaseWindowHomeSignal(freshLead),
  );
  const personalizedHeroHasReleaseWindow = Boolean(
    personalizedHeroShow && hasReleaseWindowHomeSignal(personalizedHeroShow),
  );

  // First impression should feel alive: let fresh researched launches outrank
  // unsignaled personalization, then still keep the personal pick nearby.
  const leadCandidate =
    freshLeadHasReleaseWindow && !personalizedHeroHasReleaseWindow
      ? freshLead
      : isFirstImpressionCandidate(getShow(personalizedHero), args.now)
        ? personalizedHero
        : freshLead ?? personalizedHero;
  tryAdd(
    leadCandidate,
    leadCandidate === personalizedHero ? "for-you" : "fresh",
  );
  if (personalizedHero) {
    tryAdd(personalizedHero, "for-you");
  }

  const trendingLead =
    args.trending.find((item) =>
      rankedTrending.some(
        (ranked) => getHomeShowKey(ranked) === getHomeShowKey(getShow(item)),
      ) &&
        Boolean(getShow(item)?.backdropUrl) &&
        isHeroCarouselCandidate(getShow(item), args.now),
    ) ??
    rankedTrending.find(
      (item) =>
        Boolean(item.backdropUrl) && isHeroCarouselCandidate(item, args.now),
    );
  tryAdd(trendingLead, "trending");

  const tonight = rankedAiring.find(
    (item) => Boolean(item?.backdropUrl) && isHeroCarouselCandidate(item, args.now),
  );
  tryAdd(tonight, "tonight");

  const fresh = rankedPremieres.find(
    (item) => Boolean(item?.backdropUrl) && isHeroCarouselCandidate(item, args.now),
  );
  tryAdd(fresh, "fresh");

  // Top up with additional diversified shows so the carousel has enough
  // candidates for its rotating window.
  for (const item of [...rankedForYou, ...rankedTrending, ...rankedPremieres]) {
    if (out.length >= slideLimit) break;
    if (!isHeroCarouselCandidate(item, args.now)) continue;
    tryAdd(item, "trending");
  }

  // Last resort: tonight.
  for (const item of rankedAiring) {
    if (out.length >= slideLimit) break;
    if (!isHeroCarouselCandidate(item, args.now)) continue;
    tryAdd(item, "fresh");
  }

  return out.slice(0, slideLimit);
}

export type HomeData = {
  hasProfile: boolean;
  isAuthenticated: boolean;
  /** Timestamp used for freshness ranking and release-window labels. */
  generatedAt: number;
  /** Logged-in user (raw from `users:me`). */
  me: {
    _id?: string;
    displayName?: string | null;
    username?: string | null;
    name?: string | null;
    avatarUrl?: string | null;
    favoriteShowIds?: string[] | null;
    countsReviews?: number | null;
    countsLogs?: number | null;
    countsWatchlist?: number | null;
    countsWatching?: number | null;
    countsCompleted?: number | null;
    countsDropped?: number | null;
    countsTotalShows?: number | null;
  } | null;
  /** Carousel slides (≤ 5). */
  heroSlides: HeroSlide[];
  /** "For You" rail items. */
  forYou: SignatureRailItem[];
  /** "Plotlist Heat" rail items. */
  heat: SignatureRailItem[];
  /** Current and recent premieres. */
  fresh: SignatureRailItem[];
  /** High-quality recent series with strong audience signals. */
  critics: SignatureRailItem[];
  /** Shorter, lower-commitment picks. */
  quick: SignatureRailItem[];
  /** Recs v2 facet rails ("Because you're into X"); empty until the user has a taste profile. */
  tasteRails: Array<{ key: string; title: string; items: SignatureRailItem[] }>;
  /** Streaming room cards. */
  streamingRooms: ProviderRoom[];
  /** The user's chosen streaming services (normalized keys; empty = no preference). */
  streamingProviderKeys: string[];
  /** Batched catalog freshness diagnostics, kept for local QA and observability. */
  catalogDiagnostics: HomeCatalogDiagnostics;
  /** Loading flags for skeletons. */
  loading: {
    hero: boolean;
    forYou: boolean;
    heat: boolean;
    fresh: boolean;
    critics: boolean;
    quick: boolean;
    rooms: boolean;
    tasteRails: boolean;
  };
  /** Trigger a manual refresh. */
  refresh: () => Promise<void>;
  /** Friends-related data. */
  contactMatches: any[];
  similarTaste: any[];
  suggested: any[];
  friendActivity: FriendActivityEntry[];
  feedEmpty: boolean;
  /** Contact sync state for the small nudge pill. */
  showContactSyncNudge: boolean;
  /** Whether contacts have been synced at least once. */
  hasSyncedContacts: boolean;
  /** Whether contact sync status has loaded. */
  contactStatusKnown: boolean;
  /** Lookup helper to resolve a show item back to a catalog payload. */
  getCatalogForKey: (key: string) => CatalogItem | null;
};

// The first paint and the launch of background tab queries are separate:
// a cold-start flush mustn't launch more work while home is still loading.
export function coordinateHomeLoads(jobs: Promise<() => void>[], coldLaunch: boolean) {
  let cancelled = false;
  let holding = true;
  let remaining = jobs.length;
  const held: Array<() => void> = [];
  const flush = () => {
    holding = false;
    held.splice(0).forEach((apply) => apply());
  };
  const early = coldLaunch ? setTimeout(flush, HOME_COLD_COMMIT_CAP_MS) : undefined;
  const settle = () => {
    clearTimeout(early);
    clearTimeout(cap);
    flush();
    markHomeSettled();
  };
  const cap = setTimeout(settle, HOME_INITIAL_COMMIT_CAP_MS);
  jobs.forEach((job) => {
    void job.then((apply) => {
      if (cancelled) return;
      if (holding) held.push(apply);
      else apply();
      remaining -= 1;
      if (!remaining) settle();
    });
  });
  return () => {
    cancelled = true;
    clearTimeout(early);
    clearTimeout(cap);
  };
}

export function useHomeData(): HomeData {
  const { isAuthenticated } = useAuth();
  const me = useQuery(api.users.me, isAuthenticated ? EMPTY_QUERY_ARGS : "skip");
  const hasProfile = Boolean(me?._id);

  // Community trending joins the coordinated initial load below instead of
  // subscribing live, so its arrival can never reshuffle settled rails on
  // its own render tick.
  const [trendingRaw, setTrendingRaw] = useState<AnyShowItem[]>(
    () =>
      (isAuthenticated
        ? (getHomeWarmTrending() as AnyShowItem[] | null)
        : null) ?? EMPTY_ITEMS,
  );

  const {
    results: feed,
    status: feedStatus,
  } = usePaginatedQuery(
    api.feed.listForUser,
    hasProfile ? EMPTY_QUERY_ARGS : "skip",
    FEED_PAGINATION_OPTIONS,
  );

  const contactStatus =
    useQuery(api.contacts.getStatus, hasProfile ? EMPTY_QUERY_ARGS : "skip") ??
    null;
  const contactMatches =
    useQuery(
      api.contacts.getMatches,
      hasProfile && contactStatus?.hasSynced ? PEOPLE_PREVIEW_QUERY_ARGS : "skip",
    ) ?? EMPTY_ITEMS;
  const suggested =
    useQuery(
      api.users.suggested,
      hasProfile ? PEOPLE_PREVIEW_QUERY_ARGS : "skip",
    ) ?? EMPTY_ITEMS;

  // Warm start: last session's catalog renders the discovery rails on the
  // first frame; the network load below replaces it as soon as it lands.
  const [warmCatalog] = useState<HomeCatalogPayload | null>(() => {
    if (!isAuthenticated) return null;
    const cached = getHomeWarmCatalog();
    return cached ? normalizeHomeCatalogPayload(cached) : null;
  });
  const [forYouRaw, setForYouRaw] = useState<AnyShowItem[]>(
    () => (isAuthenticated ? (getHomeWarmForYou() as AnyShowItem[] | null) : null) ?? [],
  );
  const [risingRaw, setRisingRaw] = useState<CatalogItem[]>(
    () => warmCatalog?.risingNow ?? [],
  );
  const [premieresRaw, setPremieresRaw] = useState<CatalogItem[]>(
    () => warmCatalog?.breakoutPremieres ?? [],
  );
  const [criticsRaw, setCriticsRaw] = useState<CatalogItem[]>(
    () => warmCatalog?.criticsChoice ?? [],
  );
  const [quickRaw, setQuickRaw] = useState<CatalogItem[]>(
    () => warmCatalog?.quickPicks ?? [],
  );
  const [airingRaw, setAiringRaw] = useState<CatalogItem[]>(
    () => warmCatalog?.airingToday ?? [],
  );
  const [tmdbDailyTrendingRaw, setTmdbDailyTrendingRaw] = useState<CatalogItem[]>(
    () => warmCatalog?.trendingDay ?? [],
  );
  const [tmdbTrendingRaw, setTmdbTrendingRaw] = useState<CatalogItem[]>(
    () => warmCatalog?.trendingWeek ?? [],
  );
  const [providerCatalogProviders, setProviderCatalogProviders] = useState<
    HomeCatalogPayload["providers"] | null
  >(() => warmCatalog?.providers ?? null);
  const [catalogDiagnostics, setCatalogDiagnostics] = useState<HomeCatalogDiagnostics>(
    () => getEmptyHomeCatalogDiagnostics(),
  );
  const [similarTaste, setSimilarTaste] = useState<any[]>([]);
  const [tasteRailsRaw, setTasteRailsRaw] = useState<
    Array<{ key: string; title: string; items: AnyShowItem[] }>
  >([]);
  const [tasteRailsLoading, setTasteRailsLoading] = useState(true);

  const [refreshKey, setRefreshKey] = useState(0);
  const [editorialSeedNow, setEditorialSeedNow] = useState(() => Date.now());

  // One flag per coordinated loader (not per rail): all of them normally
  // settle together in the barrier's single flush, and a straggler past the
  // commit cap only keeps its own skeletons up.
  const [forYouLoading, setForYouLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [trendingLoading, setTrendingLoading] = useState(true);

  useEffect(() => {
    let lastRefreshAt = Date.now();
    const refreshNow = () => {
      lastRefreshAt = Date.now();
      setEditorialSeedNow(lastRefreshAt);
      setRefreshKey((current) => current + 1);
    };
    const interval = setInterval(() => {
      // Ticks are skipped while backgrounded; the foreground listener below
      // catches up once the app is active again.
      if (AppState.currentState !== "active") return;
      refreshNow();
    }, EDITORIAL_SEED_REFRESH_INTERVAL_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      if (Date.now() - lastRefreshAt < EDITORIAL_SEED_REFRESH_INTERVAL_MS) return;
      refreshNow();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  // Discovery + provider loaders (tied to authentication, so cold start fires once).
  useEffect(() => {
    if (!isAuthenticated) {
      setForYouRaw([]);
      setRisingRaw([]);
      setPremieresRaw([]);
      setCriticsRaw([]);
      setQuickRaw([]);
      setAiringRaw([]);
      setTmdbDailyTrendingRaw([]);
      setTmdbTrendingRaw([]);
      setTrendingRaw(EMPTY_ITEMS);
      setProviderCatalogProviders(null);
      setCatalogDiagnostics(getEmptyHomeCatalogDiagnostics());
      setTasteRailsRaw([]);
      setTasteRailsLoading(false);
      setForYouLoading(false);
      setCatalogLoading(false);
      setTrendingLoading(false);
      return;
    }

    // These reads already have coordinated loading state. Calling the RPCs
    // directly avoids mutation observers repainting home on each response.
    const controller = new AbortController();
    const { signal } = controller;
    setForYouLoading(true);
    setCatalogLoading(true);
    setTrendingLoading(true);
    setTasteRailsLoading(true);

    // Every loader runs concurrently but resolves to an applier instead of
    // committing on arrival. The barrier below releases all appliers in one
    // callback, so React batches the whole initial payload into a single
    // render — the surface moves from warm/skeleton content to settled
    // content exactly once instead of reshuffling per response.
    const load = async <T,>(
      loader: () => Promise<T>,
      apply: (value: T) => void,
      settle: () => void,
    ): Promise<() => void> => {
      let landed: { value: T } | null = null;
      try {
        landed = { value: await loader() };
      } catch {
        // Swallow rail-level errors; the rail keeps its warm/empty state.
      }
      return () => {
        if (landed) apply(landed.value);
        settle();
      };
    };

    const jobs: Array<Promise<() => void>> = [
      load(
        async () => {
          const response = await callAction<any>(api.embeddings.getPersonalizedRecommendations, {
            limit: HOME_RAIL_POOL_LIMIT,
            utcOffsetMinutes: -new Date().getTimezoneOffset(),
            limitPerRail: TASTE_RAIL_LIMIT_PER_RAIL,
          }, { signal });
          if (!Array.isArray(response)) return response;
          // Older workers ignore limitPerRail and return just the picks.
          const rails = await callAction(api.embeddings.getHomeRecommendationRails, {
            limitPerRail: TASTE_RAIL_LIMIT_PER_RAIL,
          }, { signal }).catch(() => []);
          return { forYou: response, rails };
        },
        ({ forYou, rails }) => {
          if (Array.isArray(forYou)) {
            setForYouRaw(forYou);
            recordHomeWarmForYou(forYou);
          }
          setTasteRailsRaw(
            (Array.isArray(rails) ? rails : [])
              .filter((rail) => rail?.key?.startsWith("facet:") && Array.isArray(rail.items))
              .slice(0, 2),
          );
        },
        () => {
          setForYouLoading(false);
          setTasteRailsLoading(false);
        },
      ),
      load(
        () => loadHomeCatalog(
          (args) => callAction(api.shows.getHomeCatalog, args, { signal }),
          (args) => callAction(api.shows.getTmdbList, args, { signal }),
          signal,
        ),
        (payload) => {
          setRisingRaw(payload.risingNow ?? []);
          setPremieresRaw(payload.breakoutPremieres ?? []);
          setCriticsRaw(payload.criticsChoice ?? []);
          setQuickRaw(payload.quickPicks ?? []);
          setAiringRaw(payload.airingToday ?? []);
          setTmdbDailyTrendingRaw(payload.trendingDay ?? []);
          setTmdbTrendingRaw(payload.trendingWeek ?? []);
          setProviderCatalogProviders(payload.providers ?? {});
          setCatalogDiagnostics(payload.diagnostics);
          recordHomeWarmCatalog(payload);
        },
        () => setCatalogLoading(false),
      ),
      load(
        () =>
          callQuery<AnyShowItem[]>(
            api.trending.shows,
            TRENDING_SHOWS_QUERY_ARGS,
            { signal },
          ),
        (value) => {
          const items = Array.isArray(value) ? value : [];
          setTrendingRaw(items);
          recordHomeWarmTrending(items);
        },
        () => setTrendingLoading(false),
      ),
    ];

    const coldLaunch = !warmCatalog && refreshKey === 0;
    const cancelCommit = coordinateHomeLoads(jobs, coldLaunch);
    return () => {
      cancelCommit();
      controller.abort();
    };
  }, [isAuthenticated, refreshKey, warmCatalog]);

  const editorial = useMemo(
    () => isAuthenticated ? getRuntimeHomeEditorialSeedPayload(editorialSeedNow) : null,
    [editorialSeedNow, isAuthenticated],
  );
  const currentDemandSeedRaw = editorial?.currentDemandSeeds ?? EMPTY_ITEMS;
  const newOrBackSeedRaw = editorial?.newOrBackSeeds ?? EMPTY_ITEMS;
  const qualitySeedRaw = editorial?.qualitySeeds ?? EMPTY_ITEMS;
  const quickSeedRaw = editorial?.quickSeeds ?? EMPTY_ITEMS;

  const streamingProviderKeys = useMemo(
    () => normalizeStreamingProviderKeys(me?.streamingProviders),
    [me?.streamingProviders],
  );
  const streamingAvailability = useMemo(
    () => buildStreamingAvailabilityIndex(providerCatalogProviders, streamingProviderKeys),
    [providerCatalogProviders, streamingProviderKeys],
  );

  const providerSections = useMemo(
    () =>
      isAuthenticated && providerCatalogProviders
        ? filterSectionsToStreamingProviders(
            buildProviderSectionsFromCatalog(providerCatalogProviders, {
              now: editorialSeedNow,
            }),
            streamingProviderKeys,
          )
        : [],
    [editorialSeedNow, isAuthenticated, providerCatalogProviders, streamingProviderKeys],
  );

  // Similar taste users (only for authenticated users with profile).
  useEffect(() => {
    if (!hasProfile) {
      setSimilarTaste([]);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    void callAction<any[]>(api.embeddings.getSimilarTasteUsers, { limit: 6 }, { signal })
      .then((value) => {
        if (!signal.aborted) setSimilarTaste(value);
      })
      .catch(() => {});

    return () => controller.abort();
  }, [hasProfile, refreshKey]);

  // The live screen opens with Continue and the schedule. Reserving
  // titles for the preview-only carousel would hide the best five picks.
  const heroSlides: HeroSlide[] = EMPTY_ITEMS;

  const forYou = useMemo(() => {
    const candidates = buildForYouRailCandidates({
      forYou: forYouRaw,
      fallback: [
        ...(risingRaw as AnyShowItem[]),
        ...(premieresRaw as AnyShowItem[]),
        ...(criticsRaw as AnyShowItem[]),
        ...(tmdbTrendingRaw as AnyShowItem[]),
      ],
      heroSlides,
      availableIds: streamingAvailability,
      now: editorialSeedNow,
    });
    const items = candidates
      .map((catalog) => toRailItem(catalog, editorialSeedNow))
      .filter((item): item is SignatureRailItem => Boolean(item))
      .slice(0, HOME_RAIL_POOL_LIMIT);
    // Keep the strongest matches anchored even as nearby peers rotate.
    return rotateHomeRailForEpoch(items, "for-you", {
      now: editorialSeedNow,
      keepTop: 3,
    });
  }, [
    forYouRaw,
    risingRaw,
    premieresRaw,
    criticsRaw,
    tmdbTrendingRaw,
    heroSlides,
    editorialSeedNow,
    streamingAvailability,
  ]);

  const heat = useMemo(() => {
    const items = buildHeatRailCandidates({
      trending: trendingRaw,
      dailyTrending: tmdbDailyTrendingRaw,
      rising: risingRaw as AnyShowItem[],
      weeklyTrending: tmdbTrendingRaw as AnyShowItem[],
      curatedDemand: currentDemandSeedRaw,
      heroSlides,
      forYou,
      now: editorialSeedNow,
    })
      .map((catalog) => toRailItem(catalog, editorialSeedNow))
      .filter((item): item is SignatureRailItem => Boolean(item))
      .slice(0, HOME_RAIL_POOL_LIMIT);
    // Heat reads like a chart, so its top three stay anchored; only the tail
    // rotates through the day.
    return rotateHomeRailForEpoch(items, "heat", {
      now: editorialSeedNow,
      keepTop: 3,
    });
  }, [
    trendingRaw,
    tmdbDailyTrendingRaw,
    risingRaw,
    tmdbTrendingRaw,
    currentDemandSeedRaw,
    heroSlides,
    forYou,
    editorialSeedNow,
  ]);

  const fresh = useMemo(() => {
    const primary = buildFreshRailCandidates({
      curatedNewOrBack: newOrBackSeedRaw as AnyShowItem[],
      premieres: premieresRaw as AnyShowItem[],
      airing: airingRaw as AnyShowItem[],
      rising: risingRaw as AnyShowItem[],
      weeklyTrending: tmdbTrendingRaw as AnyShowItem[],
      trending: trendingRaw,
      forYou,
      heroSlides,
      now: editorialSeedNow,
    })
      .map((catalog) => toRailItem(catalog as AnyShowItem, editorialSeedNow))
      .filter((item): item is SignatureRailItem => Boolean(item))
      .slice(0, HOME_RAIL_POOL_LIMIT);
    const items = appendFreshEditorialTopUpRailItems(
      primary,
      newOrBackSeedRaw as AnyShowItem[],
      editorialSeedNow,
    ).slice(0, HOME_RAIL_POOL_LIMIT);
    // The nearest releases stay up front; the longer tail rotates per epoch.
    return rotateHomeRailForEpoch(items, "fresh", {
      now: editorialSeedNow,
      keepTop: 2,
    });
  }, [
    premieresRaw,
    airingRaw,
    risingRaw,
    tmdbTrendingRaw,
    newOrBackSeedRaw,
    trendingRaw,
    heroSlides,
    forYou,
    editorialSeedNow,
  ]);

  const critics = useMemo(() => {
    const items = buildQualityRailCandidates({
      critics: criticsRaw as AnyShowItem[],
      qualitySeeds: qualitySeedRaw as AnyShowItem[],
      weeklyTrending: tmdbTrendingRaw as AnyShowItem[],
      rising: risingRaw as AnyShowItem[],
      premieres: premieresRaw as AnyShowItem[],
      trending: trendingRaw,
      forYouRaw,
      heroSlides,
      seenRails: [...forYou, ...heat, ...fresh],
      now: editorialSeedNow,
    })
      .map((catalog) => toRailItem(catalog as AnyShowItem, editorialSeedNow))
      .filter((item): item is SignatureRailItem => Boolean(item))
      .slice(0, HOME_RAIL_POOL_LIMIT);
    return rotateHomeRailForEpoch(items, "critics", {
      now: editorialSeedNow,
      keepTop: 3,
    });
  }, [
    criticsRaw,
    tmdbTrendingRaw,
    qualitySeedRaw,
    risingRaw,
    premieresRaw,
    trendingRaw,
    forYouRaw,
    heroSlides,
    forYou,
    heat,
    fresh,
    editorialSeedNow,
  ]);

  const quick = useMemo(() => {
    const items = buildQuickRailItems({
      quickRaw: quickRaw as AnyShowItem[],
      quickSeedRaw: quickSeedRaw as AnyShowItem[],
      risingRaw: risingRaw as AnyShowItem[],
      tmdbTrendingRaw: tmdbTrendingRaw as AnyShowItem[],
      heroSlides,
      forYou,
      heat,
      fresh,
      critics,
      now: editorialSeedNow,
    });
    return rotateHomeRailForEpoch(items, "quick", {
      now: editorialSeedNow,
      keepTop: 3,
    });
  }, [
    quickRaw,
    quickSeedRaw,
    risingRaw,
    tmdbTrendingRaw,
    heroSlides,
    forYou,
    heat,
    fresh,
    critics,
    editorialSeedNow,
  ]);

  // Build a lookup table to resolve rail/hero item keys to catalog payloads.
  const catalogIndex = useMemo(() => {
    const index = new Map<string, CatalogItem>();
    const collect = (items: AnyShowItem[]) => {
      items.forEach((item) => {
        const show = toCatalog(item);
        if (show) {
          index.set(String(getHomeDataItemKey(item)), show);
          if (show.externalId) index.set(`${show.externalSource ?? "tmdb"}:${show.externalId}`, show);
        }
      });
    };
    collect(trendingRaw);
    collect(forYouRaw);
    collect(risingRaw as AnyShowItem[]);
    collect(premieresRaw as AnyShowItem[]);
    collect(criticsRaw as AnyShowItem[]);
    collect(quickRaw as AnyShowItem[]);
    collect(currentDemandSeedRaw as AnyShowItem[]);
    collect(newOrBackSeedRaw as AnyShowItem[]);
    collect(qualitySeedRaw as AnyShowItem[]);
    collect(quickSeedRaw as AnyShowItem[]);
    collect(airingRaw as AnyShowItem[]);
    collect(tmdbDailyTrendingRaw as AnyShowItem[]);
    collect(tmdbTrendingRaw as AnyShowItem[]);
    tasteRailsRaw.forEach((rail) => collect(rail.items));
    providerSections.forEach((section) =>
      collect(section.items as AnyShowItem[]),
    );
    return index;
  }, [
    trendingRaw,
    forYouRaw,
    risingRaw,
    premieresRaw,
    criticsRaw,
    quickRaw,
    currentDemandSeedRaw,
    newOrBackSeedRaw,
    qualitySeedRaw,
    quickSeedRaw,
    airingRaw,
    tmdbDailyTrendingRaw,
    tmdbTrendingRaw,
    tasteRailsRaw,
    providerSections,
  ]);

  const getCatalogForKey = useCallback(
    (key: string) => catalogIndex.get(key) ?? null,
    [catalogIndex],
  );

  // Facet rails render below For You, so anything already shown there (or
  // in an earlier facet rail) moves behind the distinct picks — and is
  // dropped outright while the rail still clears the distinct floor. Rails
  // that thin out below 4 items disappear entirely.
  const tasteRails = useMemo(() => {
    const seen = createRailSeenSet(forYou);
    return tasteRailsRaw
      .map((rail) => {
        const items = removeOrDemotePreviewedHomeRailItems(
          rail.items
            .filter((item) => isAvailableForHomeNow(getShow(item), editorialSeedNow))
            .map((item) => toRailItem(item, editorialSeedNow))
            .filter((item): item is SignatureRailItem => item !== null),
          seen,
          MIN_POSTER_RAIL_ITEMS,
          HOME_RAIL_DISTINCT_FLOOR,
        ).slice(0, HOME_RAIL_POOL_LIMIT);
        items.forEach((item) => {
          seen.add(item.key);
          const titleKey = getHomeTitleDiversityKey(item.title);
          if (titleKey) seen.add(titleKey);
        });
        return { key: rail.key, title: rail.title, items };
      })
      .filter((rail) => rail.items.length >= MIN_POSTER_RAIL_ITEMS);
  }, [tasteRailsRaw, forYou, editorialSeedNow]);

  const refresh = useCallback(async () => {
    // Only the queries home renders; the catalog loaders below re-run off
    // refreshKey. A blanket ["plotlist-rpc"] invalidation refetched every
    // query any other mounted screen had ever asked for.
    await queryClient.invalidateQueries({
      predicate: (query) => isHomeSurfaceQueryKey(query.queryKey),
    });
    setEditorialSeedNow(Date.now());
    setRefreshKey((current) => current + 1);
  }, []);

  const showContactSyncNudge =
    hasProfile && contactStatus?.hasSynced === false;

  const viewerId = me?._id ?? null;
  const friendActivity = useMemo(
    () =>
      buildFriendActivity(feed, {
        viewerId,
        sinceMs: FRESH_FEED_WINDOW_MS,
      }).slice(0, 6),
    [feed, viewerId],
  );
  const feedEmpty = friendActivity.length === 0 && feedStatus !== "LoadingFirstPage";

  const heroLoading = heroSlides.length === 0 && (forYouLoading || catalogLoading);
  const heatLoading =
    trendingRaw.length === 0 &&
    tmdbDailyTrendingRaw.length === 0 &&
    (catalogLoading || trendingLoading);
  const hasSyncedContacts = Boolean(contactStatus?.hasSynced);
  const contactStatusKnown = Boolean(contactStatus);

  const loading = useMemo(
    () => ({
      hero: heroLoading,
      forYou: forYouLoading,
      tasteRails: tasteRailsLoading,
      heat: heatLoading,
      fresh: catalogLoading,
      critics: catalogLoading,
      quick: catalogLoading,
      rooms: catalogLoading,
    }),
    [
      heroLoading,
      forYouLoading,
      tasteRailsLoading,
      heatLoading,
      catalogLoading,
    ],
  );

  // The hook's consumers memoize on individual fields, but the returned
  // object itself must also stay referentially stable across renders that
  // change none of its fields — otherwise every `[data]`-style dependency
  // downstream reruns on each render.
  return useMemo<HomeData>(
    () => ({
      hasProfile,
      isAuthenticated,
      generatedAt: editorialSeedNow,
      me: me ?? null,
      heroSlides,
      forYou,
      heat,
      fresh,
      critics,
      quick,
      tasteRails,
      streamingRooms: providerSections,
      streamingProviderKeys,
      catalogDiagnostics,
      loading,
      refresh,
      contactMatches,
      similarTaste,
      suggested,
      friendActivity,
      feedEmpty,
      showContactSyncNudge,
      hasSyncedContacts,
      contactStatusKnown,
      getCatalogForKey,
    }),
    [
      hasProfile,
      isAuthenticated,
      editorialSeedNow,
      me,
      heroSlides,
      forYou,
      heat,
      fresh,
      critics,
      quick,
      tasteRails,
      providerSections,
      streamingProviderKeys,
      catalogDiagnostics,
      loading,
      refresh,
      contactMatches,
      similarTaste,
      suggested,
      friendActivity,
      feedEmpty,
      showContactSyncNudge,
      hasSyncedContacts,
      contactStatusKnown,
      getCatalogForKey,
    ],
  );
}
