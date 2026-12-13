import type { IncomingMessage } from "node:http";

import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { chunkForSqlParams, ilike, ilikeContains, queryInChunks } from "./sql-dialect";
import { z } from "zod";

import {
  blocks,
  comments,
  contactSyncEntries,
  episodeProgress,
  feedItems,
  followRequests,
  follows,
  likes,
  lists,
  listFollows,
  listItems,
  notifications,
  phoneVerificationRequests,
  pushPlatformValues,
  pushTokens,
  releaseEvents,
  reports,
  reviews,
  showNotificationMutes,
  shows,
  tmdbDetailsCache,
  tmdbSeasonCache,
  tmdbListCache,
  tmdbSearchCache,
  userTastePreferences,
  users,
  watchLogs,
  watchStates,
  watchStatusValues,
} from "../../db/schema";
import { db } from "./db";
import { ApiError } from "./errors";
import { createId } from "./ids";
import { moderateText } from "./moderation";
import { preferEstablishedShows } from "./catalog-duplicates";
import { askPlotlist, getAskStatus } from "./ask-plotlist";
import { getCatchupBrief, getCatchupStatus } from "./catchup";
import { getBlend, getBlendStatus } from "./blend";
import { searchMemory } from "./memory-search";
import { createVibeList } from "./vibe-lists";
import { appendVibeExclusion } from "../../lib/vibeLists";
import { createCalendarFeedToken } from "./calendar-feed";
import { requirePro, userHasPro } from "./pro";
import { ensurePhoneIdentity } from "./auth";
import { normalizePhoneNumber, hashPhoneNumber, matchesAppReviewBypass } from "./phone";
import {
  getAccessTokenUserId,
  getOptionalAuthUser,
  getOptionalAuthUserId,
  requireAuthUser,
  requireAuthUserId,
  runWithSpeculativeAuth,
} from "./request-auth";
import { getStaleReleaseShowIds, refreshTrackedReleaseCalendarForUser } from "./release-refresh";
import { skipRpcEdgeCache } from "./edge-cache";
import { clientRateLimitKey, enforceRateLimit, rateLimitKey } from "./rate-limit";
import { buildPersonPreviews, normalizeSearchText, toClientUser } from "./social";
import {
  clearContactSync,
  getContactMatchedUsers,
  getContactMatches,
  getContactStatus,
  getInviteCandidates,
  linkJoinedUserToContacts,
  markContactInvited,
  searchInviteCandidates,
  syncContactSnapshot,
} from "./contacts";
import { getUsersByIdsChunked } from "./user-lookup";
import { countSharedShows, loadSimilarTasteCandidates } from "./similar-taste";
import { rankPeopleSearchResults } from "../../lib/peopleSearch";
import { sendPhoneVerificationCode, verifyPhoneVerificationCode } from "./twilio";
import { createUploadToken, getRequestOrigin } from "./uploads";
import {
  getFacetBrowse,
  getFacetPreviews,
  getFacetShows,
  getHomeRecommendationRailsV2,
  getHomeRecommendationsV2,
  getProfileTasteExperienceV2,
  getShowFacets,
  getSimilarShowsV2,
  getSmartListsV2,
  vibeSearchShows,
} from "./recs-handlers";
import { computeTasteMatchPercentsForViewer, gatherSignals } from "./recs";
import { accumulateSignals } from "../../lib/plotlist/recsRanking";
import { DISCOVER_FETCH_LIMIT, SEARCH_DISCOVER_SECTIONS } from "../../lib/searchDiscover";
import { rankHomeShows, type HomeLane, type HomeRankableShow } from "../../lib/homeRanking";
import {
  getTmdbListPageNumbers,
  projectHomeRailRankedItems,
  projectHomeRailShow,
  projectHomeRailShows,
} from "../../lib/plotlist/homeRailPayload";
import { normalizeStreamingProviderKeys } from "../../lib/streamingProviders";
import {
  getWatchProviderKeys,
  getWatchServiceTmdbProviderIds,
  resolveWatchProviders,
} from "../../lib/watchProviders";
import {
  isHomeCatalogCacheFresh,
  isHomeCatalogCacheUsableAfterError,
} from "../../lib/homeCatalogCache";
import {
  getHomeEditorialSeedItems,
  getHomeEditorialProviderSeedItems,
  type HomeEditorialSeedGroup,
  type HomeEditorialProviderKey,
} from "../../lib/homeEditorialSeeds";
import {
  addDaysToDateOnlyString,
  buildReleaseCalendarData,
  extractTmdbReleaseProviders,
  getDateOnlyStartTimestamp,
  getDateOnlyStartTimestampForOffset,
  getLocalDateString,
  getReleaseCalendarShowIds,
  getUserLocalDayContext,
  isCalendarPeriodAfterLocalToday,
  isDateOnlyString,
  RELEASE_CALENDAR_MAX_ITEMS,
  RELEASE_CALENDAR_PROVIDER_OPTIONS,
  type ReleaseCalendarShowSource,
} from "../../lib/releaseCalendar";
import {
  CONTINUE_RAIL_LIMIT,
  CONTINUE_WATCHING_TIER_UPCOMING_UNDATED,
  getContinueWatchingOrderTier,
  isContinueRailEligible,
  isContinueWatchingFutureRelease,
  rankContinueWatchingItems,
} from "../../lib/continueWatchingOrder";
import {
  buildContinueCandidate,
  isShowEnded,
  readSeasonSummaries,
  type ContinueCandidateCore,
  type ContinueSeasonSummary,
} from "../../lib/continueCandidateBuilder";
import {
  CONTINUE_EPISODE_QUEUE_DEPTH,
  normalizeContinueEpisodeQueue,
  type ContinueQueuedEpisode,
} from "../../lib/continueEpisodeQueue";
import { deferBackgroundWork } from "./background";
import { mapWithConcurrency } from "./concurrency";
import {
  planWatchStatusReconciliation,
  selectWatchStatesToReconcile,
  type ReconcilableWatchState,
} from "../../lib/watchStatusReconciliation";
import { parseLibrarySort, sortLibraryEntries } from "../../lib/librarySort";
import {
  classifyCachedDetailFreshness,
  mergeEpisodeProgressRows,
} from "./status-change-details";
import {
  fetchAndCacheSeason,
  findCachedSeasonEpisode,
  readSeasonCacheEntries,
  seasonCacheKey,
  slimSeasonPayload,
  upsertSeasonCacheEntry,
  SEASON_CACHE_PAYLOAD_VERSION,
  type CachedSeasonEpisode,
  type CachedSeasonPayload,
} from "./season-cache";
import { getImdbRatings } from "./imdb-ratings";
import {
  notifyComment,
  notifyFollow,
  notifyFollowAccepted,
  notifyFollowRequest,
  notifyLike,
  notifyListFollow,
  resolveTargetOwner,
} from "./notifications";
import {
  getBlockedEitherWayIdSet,
  getBlockStatus,
  getProfileAudience,
  getViewerBlockedIdSet,
  isBlockedEitherWay,
} from "./privacy";
import {
  canViewProfileSection,
  canViewTasteHistory,
  canViewPrivateProfileContent,
  PROFILE_VISIBILITY_VALUES,
  resolveProfileVisibility,
} from "../../lib/profilePrivacy";
import {
  mergeNotificationPreferences,
  type NotificationType,
  resolveDigestHour,
  resolveNotificationPreferences,
} from "../../lib/notificationContent";
import { getWatchInsightsForUser } from "./watch-insights";
import { redactAllTimeInsights } from "../../lib/watchInsights";
import { isTraktConfigured } from "./trakt";
import {
  cancelTraktImportJob,
  disconnectTraktAccount,
  getTraktImportStatus,
  pollTraktDeviceAuth,
  runInitialSliceForJob,
  runTraktImportTickForUser,
  startTraktDeviceAuth,
  startTraktImportJob,
} from "./trakt-import";
import { isEpisodeVerified } from "../../lib/episodeProgressState";
import {
  computeShowProgressFacts,
  computeWatchTierFacts,
  isWatchTierStatus,
  listReleasedEpisodes,
  readLastAiredEpisode,
  resolveStatusAfterEpisodeChange,
  resolveWatchTier,
  type LegacyWatchStatus,
  type ShowProgressFacts,
  type WatchStatus,
} from "../../lib/watchStatusTransitions";

type RpcHandler = (input: {
  args: any;
  req: IncomingMessage;
}) => Promise<unknown>;

const ensureProfileArgs = z.object({
  username: z.string().optional(),
  displayName: z.string().optional(),
});

// "following" is accepted from older clients and normalized to "followers".
const profileVisibilityValueArg = z.enum(["public", "followers", "private", "following"]);

const profileVisibilityArgs = z.object({
  favorites: profileVisibilityValueArg.optional(),
  currentlyWatching: profileVisibilityValueArg.optional(),
  watchlist: profileVisibilityValueArg.optional(),
});

const updateProfileArgs = z.object({
  username: z.string().optional(),
  displayName: z.string().optional(),
  bio: z.string().nullable().optional(),
  favoriteShowIds: z.array(z.string()).optional(),
  favoriteGenres: z.array(z.string()).optional(),
  avatarStorageId: z.string().optional(),
  // Pro customization; null clears the backdrop. Setting requires Pro,
  // clearing is always allowed so lapsed subscribers aren't stuck.
  profileBackdropStorageId: z.string().nullable().optional(),
  profileVisibility: profileVisibilityArgs.optional(),
  releaseCalendarPreferences: z
    .object({
      selectedProviders: z.array(z.string()),
    })
    .optional(),
  streamingProviders: z.array(z.string().max(40)).max(20).optional(),
});

const setOnboardingStepArgs = z.object({
  step: z.enum(["profile", "follow", "shows", "complete"]),
});

const followArgs = z.object({
  userIdToFollow: z.string().min(1),
});

const unfollowArgs = z.object({
  userIdToUnfollow: z.string().min(1),
});

const optionalLimitArgs = z.object({
  limit: z.number().int().positive().optional(),
});

const askConstraintsSchema = z.object({
  semanticQuery: z.string().trim().min(1).max(500),
  similarToShowId: z.string().min(1).max(128).optional(),
  maxEpisodeMinutes: z.number().nullish(),
  finishedOnly: z.boolean().optional(),
  airingOnly: z.boolean().optional(),
  yearMin: z.number().nullish(),
  yearMax: z.number().nullish(),
  excludeTerms: z.array(z.string().max(60)).max(12).optional(),
  onMyServices: z.boolean().optional(),
  moods: z.array(z.string().max(40)).max(8).optional(),
});

const homeRecommendationsArgs = optionalLimitArgs.extend({
  utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
  limitPerRail: z.number().int().positive().optional(),
});

const getStorageUrlArgs = z.object({
  storageId: z.string().min(1),
});

const syncContactsArgs = z.object({
  entries: z.array(
    z.object({
      sourceRecordId: z.string().optional(),
      displayName: z.string().optional(),
      phone: z.string(),
    }),
  ),
});

const targetArgs = z.object({
  targetType: z.enum(["review", "log", "list"]),
  targetId: z.string().min(1),
});

// Likes reach one level deeper than comments: individual comments are
// likeable, but comments can't be commented on via targetType (replies use
// parentId instead).
const likeTargetArgs = z.object({
  targetType: z.enum(["review", "log", "list", "comment"]),
  targetId: z.string().min(1),
});

// Inbox filter tabs. Types outside every list (future ones) still show
// under "all".
const NOTIFICATION_FILTER_TYPES = {
  social: [
    "follow",
    "follow_request",
    "follow_accepted",
    "contact_joined",
    "list_follow",
    "like",
    "comment",
  ],
  shows: ["episode", "premiere", "streaming", "vibe_arrival", "vibe_digest", "monthly_recap"],
} as const satisfies Record<string, readonly NotificationType[]>;
const notificationListFilterArgs = z.object({
  filter: z.enum(["social", "shows"]).optional(),
});

const paginationArgs = z
  .object({
    paginationOpts: z
      .object({
        cursor: z.string().nullable().optional(),
        numItems: z.number().int().positive().optional(),
      })
      .optional(),
  })
  .passthrough();

type AnyRow = { id: string; [key: string]: unknown };

function toDoc<T extends AnyRow>(row: T | null | undefined) {
  return row ? ({ ...row, _id: row.id, _creationTime: row.createdAt } as any) : null;
}

function pageRows<T>(rows: T[], args: any) {
  const parsed = paginationArgs.parse(args ?? {});
  const start = Number(parsed.paginationOpts?.cursor ?? 0) || 0;
  const numItems = parsed.paginationOpts?.numItems ?? 20;
  const page = rows.slice(start, start + numItems);
  const next = start + page.length;
  return {
    page,
    continueCursor: String(next),
    isDone: next >= rows.length,
  };
}

// pageRows for rows whose payload is expensive to build: slices the page
// first and builds only that. `build` must map rows 1:1 and in order, so
// cursors and isDone come out exactly as pageRows over the built list.
async function pageRowsBuilt<T, D>(rows: T[], args: any, build: (page: T[]) => Promise<D[]>) {
  const parsed = paginationArgs.parse(args ?? {});
  const start = Number(parsed.paginationOpts?.cursor ?? 0) || 0;
  const numItems = parsed.paginationOpts?.numItems ?? 20;
  const pageSource = rows.slice(start, start + numItems);
  const page = pageSource.length > 0 ? await build(pageSource) : [];
  const next = start + page.length;
  return {
    page,
    continueCursor: String(next),
    isDone: next >= rows.length,
  };
}

// Reads just enough of an ordered query for pageRows(args) to come out as it
// would over the whole (filtered) result, instead of loading every row.
// `read(limit)` runs the query (null = unbounded); `keep` applies any row
// filter (e.g. blocks — start its lookup before calling so it overlaps the
// read). The window over-fetches a buffer past the page; the returned rows
// are the full result when the read ran dry, otherwise a filtered prefix
// long enough to hold the page plus one row, which pins isDone = false just
// as the full list would. If filtering eats the buffer — rare — or the
// cursor is unusual, it falls back to the unbounded read.
async function readPageWindow<T>(
  args: any,
  read: (limit: number | null) => Promise<T[]>,
  keep: (rows: T[]) => T[] | Promise<T[]> = (rows) => rows,
): Promise<T[]> {
  const parsed = paginationArgs.parse(args ?? {});
  const start = Number(parsed.paginationOpts?.cursor ?? 0) || 0;
  const numItems = parsed.paginationOpts?.numItems ?? 20;
  const fetchLimit = start + numItems * 2 + 20;
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(fetchLimit)) {
    return await keep(await read(null));
  }
  const windowRows = await read(fetchLimit);
  const kept = await keep(windowRows);
  if (windowRows.length < fetchLimit || kept.length > start + numItems) {
    return kept;
  }
  return await keep(await read(null));
}

function showToDoc(show: typeof shows.$inferSelect | null | undefined) {
  return toDoc(show);
}

type SeasonSummary = ContinueSeasonSummary;

type UpNextEnrichableEntry = {
  externalSource: string | null;
  externalId: string | null;
  isCaughtUp: boolean;
  isUpcoming: boolean;
  nextEpisodeUnverified: boolean;
  nextSeasonNumber: number;
  nextEpisodeNumber: number;
  nextEpisodeName: string | null;
  nextEpisodeStillUrl: string | null;
  nextEpisodeOverview: string | null;
  nextEpisodeRuntime: number | null;
  nextAirDate: number | null;
  nextReleaseDate: number | null;
  nextEpisodeReleasedToday: boolean;
  /** When the next episode aired (or airs), even if already in the past. */
  nextEpisodeAirDateTs: number | null;
  nextEpisodes: ContinueQueuedEpisode[];
  totalEpisodes: number;
  seasons: SeasonSummary[];
  sortTimestamp: number;
};

type UpNextEnrichmentContext = {
  now: number;
  today: string;
  utcOffsetMinutes: number | null;
  /** Date-only lower bound for an aired episode to still count as "new". */
  releasedSince: string;
};

// Seasons with no cached copy at all block on TMDB (parallel, bounded);
// seasons whose cached copy merely expired serve stale and refresh in the
// background, so a warm rail never waits on TMDB. Generous now that the
// account is on Workers Paid (1000 subrequests/invocation).
const MAX_INLINE_SEASON_FETCHES = 24;
const MAX_BACKGROUND_SEASON_REFRESHES = 24;
// /continue enriches the top of its ready bucket only.
const MAX_CONTINUE_PAGE_ENRICHMENT = 40;
// A season whose latest dated episode aired within this window is "active":
// an undated episode in it hasn't aired yet rather than being sloppy data.
const ACTIVE_SEASON_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

function toQueuedEpisode(episode: CachedSeasonEpisode): ContinueQueuedEpisode {
  const airDate =
    episode.airDate && isDateOnlyString(episode.airDate) ? episode.airDate : null;
  return {
    seasonNumber: episode.seasonNumber,
    episodeNumber: episode.episodeNumber,
    name: episode.name,
    stillUrl: episode.stillUrl,
    overview: episode.overview,
    runtime: episode.runtime,
    airDate,
    airDateTs: airDate ? getDateOnlyStartTimestamp(airDate) : null,
  };
}

// The season the details summary says follows `seasonNumber` — preferring
// one that already lists episodes over an announced-but-empty placeholder.
function getFollowingSeasonNumber(seasons: SeasonSummary[], seasonNumber: number) {
  const later = seasons.filter((season) => season.seasonNumber > seasonNumber);
  return (
    (later.find((season) => season.episodeCount > 0) ?? later[0])?.seasonNumber ?? null
  );
}

function getLatestDatedAirDate(payload: CachedSeasonPayload | undefined) {
  let latest: string | null = null;
  for (const episode of payload?.episodes ?? []) {
    if (episode.airDate && isDateOnlyString(episode.airDate)) {
      if (!latest || episode.airDate > latest) latest = episode.airDate;
    }
  }
  return latest;
}

type SeasonFetchRequest = { externalId: string; seasonNumber: number; priority: number };

// Fill next-episode metadata (name, still, overview, runtime, air date) from
// the season cache, settle the episode's air status, and build the short
// queue of episodes after it so a mark-watched tap can paint the new next
// episode without a round trip.
async function enrichUpNextEntriesWithSeasonMetadata(
  entries: UpNextEnrichableEntry[],
  { now, today, utcOffsetMinutes, releasedSince }: UpNextEnrichmentContext,
) {
  const targets = entries.filter(
    (entry) =>
      entry.externalSource === "tmdb" &&
      typeof entry.externalId === "string" &&
      !entry.isCaughtUp &&
      entry.nextSeasonNumber >= 1 &&
      entry.nextEpisodeNumber >= 1,
  );
  if (targets.length === 0) {
    return;
  }

  // Every target needs its current season; targets near a season boundary
  // also read the following one so the queue can cross it (a finale mark
  // then paints S(n+1)E1 instantly).
  const requests: Array<{ externalId: string; seasonNumber: number }> = [];
  const followingSeasonByEntry = new Map<UpNextEnrichableEntry, number>();
  for (const entry of targets) {
    const externalId = entry.externalId as string;
    requests.push({ externalId, seasonNumber: entry.nextSeasonNumber });
    const currentSeason = entry.seasons.find(
      (season) => season.seasonNumber === entry.nextSeasonNumber,
    );
    const remainingAfterNext = currentSeason
      ? currentSeason.episodeCount - entry.nextEpisodeNumber
      : 0;
    if (remainingAfterNext < CONTINUE_EPISODE_QUEUE_DEPTH) {
      const following = getFollowingSeasonNumber(entry.seasons, entry.nextSeasonNumber);
      if (following !== null) {
        followingSeasonByEntry.set(entry, following);
        requests.push({ externalId, seasonNumber: following });
      }
    }
  }
  const cached = await readSeasonCacheEntries(requests);

  // Ready cards claim the fetch budget ahead of upcoming ones (whose
  // metadata is mostly decorative), most recent activity first.
  const missing = new Map<string, SeasonFetchRequest>();
  const expired = new Map<string, SeasonFetchRequest>();
  const remember = (
    bucket: Map<string, SeasonFetchRequest>,
    key: string,
    request: SeasonFetchRequest,
  ) => {
    const existing = bucket.get(key);
    if (!existing || existing.priority < request.priority) {
      bucket.set(key, request);
    }
  };
  for (const entry of targets) {
    const externalId = entry.externalId as string;
    const priority =
      (entry.isUpcoming ? 0 : Number.MAX_SAFE_INTEGER / 2) +
      Math.min(Math.max(entry.sortTimestamp, 0), Number.MAX_SAFE_INTEGER / 4);
    const seasonNumbers = [entry.nextSeasonNumber, followingSeasonByEntry.get(entry)].filter(
      (value): value is number => typeof value === "number",
    );
    for (const seasonNumber of seasonNumbers) {
      const key = seasonCacheKey(externalId, seasonNumber);
      const cacheEntry = cached.get(key);
      if (!cacheEntry) {
        remember(missing, key, { externalId, seasonNumber, priority });
      } else if (cacheEntry.expiresAt <= now) {
        remember(expired, key, { externalId, seasonNumber, priority });
      }
    }
  }
  const byPriority = (bucket: Map<string, SeasonFetchRequest>) =>
    Array.from(bucket.values()).sort((left, right) => right.priority - left.priority);

  const inlineTargets = byPriority(missing).slice(0, MAX_INLINE_SEASON_FETCHES);
  const fetchedPayloads = await Promise.all(
    inlineTargets.map((request) =>
      fetchAndCacheSeason(request.externalId, request.seasonNumber, now, {
        deferWrite: true,
      }),
    ),
  );
  inlineTargets.forEach((request, index) => {
    const payload = fetchedPayloads[index];
    if (payload) {
      cached.set(seasonCacheKey(request.externalId, request.seasonNumber), {
        payload,
        fetchedAt: now,
        expiresAt: now,
      });
    }
  });
  for (const request of byPriority(expired).slice(0, MAX_BACKGROUND_SEASON_REFRESHES)) {
    deferBackgroundWork(
      fetchAndCacheSeason(request.externalId, request.seasonNumber, now),
      `season refresh ${request.externalId}:${request.seasonNumber}`,
    );
  }

  for (const entry of targets) {
    const externalId = entry.externalId as string;
    const currentPayload = cached.get(
      seasonCacheKey(externalId, entry.nextSeasonNumber),
    )?.payload;

    const queue: ContinueQueuedEpisode[] = [];
    if (currentPayload) {
      for (const episode of currentPayload.episodes) {
        if (episode.episodeNumber > entry.nextEpisodeNumber) {
          queue.push(toQueuedEpisode(episode));
        }
      }
    }
    const followingSeason = followingSeasonByEntry.get(entry);
    if (typeof followingSeason === "number" && queue.length < CONTINUE_EPISODE_QUEUE_DEPTH) {
      const followingPayload = cached.get(
        seasonCacheKey(externalId, followingSeason),
      )?.payload;
      for (const episode of followingPayload?.episodes ?? []) {
        queue.push(toQueuedEpisode(episode));
      }
    }
    entry.nextEpisodes = normalizeContinueEpisodeQueue(queue).slice(
      0,
      CONTINUE_EPISODE_QUEUE_DEPTH,
    );

    // The season cache refreshes far more often than the details summary;
    // when it lists more episodes, the card's total shouldn't lag behind.
    if (currentPayload) {
      const summaryTotal = entry.seasons.reduce(
        (sum, season) => sum + season.episodeCount,
        0,
      );
      const summaryCount =
        entry.seasons.find((season) => season.seasonNumber === entry.nextSeasonNumber)
          ?.episodeCount ?? 0;
      const extra = currentPayload.episodes.length - summaryCount;
      if (extra > 0) {
        entry.totalEpisodes = Math.max(entry.totalEpisodes, summaryTotal + extra);
      }
    }

    const episode = findCachedSeasonEpisode(currentPayload, entry.nextEpisodeNumber);
    if (!episode) {
      continue;
    }
    entry.nextEpisodeName = episode.name ?? entry.nextEpisodeName;
    entry.nextEpisodeStillUrl = episode.stillUrl ?? entry.nextEpisodeStillUrl;
    entry.nextEpisodeOverview = episode.overview;
    entry.nextEpisodeRuntime = episode.runtime;
    const airDate =
      episode.airDate && isDateOnlyString(episode.airDate) ? episode.airDate : null;
    if (airDate) {
      // Recorded even for past dates: the Continue surface uses this to tell
      // a just-dropped episode from an old backlog.
      entry.nextEpisodeAirDateTs = getDateOnlyStartTimestamp(airDate);
    }

    // Release events are the fresher source when they spoke; otherwise the
    // season cache decides the episode's air status outright.
    if (entry.nextReleaseDate || entry.nextEpisodeReleasedToday) {
      continue;
    }
    if (!airDate) {
      // Listed but undated. In a season that is currently airing (or one the
      // summary couldn't vouch for) that means not out yet; in an old season
      // it is just thin metadata and the card stays actionable.
      const latestDated = getLatestDatedAirDate(currentPayload);
      const seasonIsActive =
        latestDated !== null &&
        now - getDateOnlyStartTimestamp(latestDated) <= ACTIVE_SEASON_WINDOW_MS;
      if (seasonIsActive || entry.nextEpisodeUnverified) {
        entry.isUpcoming = true;
        entry.nextAirDate = null;
      }
      continue;
    }
    if (airDate > today) {
      entry.nextAirDate = getDateOnlyStartTimestamp(airDate);
      entry.isUpcoming = true;
      entry.nextEpisodeUnverified = false;
      continue;
    }
    // Aired. A card the details summary couldn't vouch for ("coming soon"
    // only because the summary's episode count lagged) is in fact ready.
    if (entry.nextEpisodeUnverified) {
      entry.isUpcoming = false;
      entry.nextAirDate = null;
      entry.nextEpisodeUnverified = false;
    }
    if (airDate === today) {
      entry.nextEpisodeReleasedToday = true;
    }
    if (airDate >= releasedSince && !entry.isUpcoming) {
      // A recent drop the release calendar didn't cover still counts as one:
      // badge it and rank it by the start of its air day, user-local.
      entry.nextReleaseDate = getDateOnlyStartTimestamp(airDate);
      entry.sortTimestamp = Math.max(
        entry.sortTimestamp,
        getDateOnlyStartTimestampForOffset(airDate, utcOffsetMinutes),
      );
    }
  }
}

type ShowMetadataContext = {
  show: typeof shows.$inferSelect | null;
  /** Slim details payload (status / seasons / last-aired); undefined when uncached. */
  detailPayload: unknown;
  /** Cache row id, so a stale row can be refreshed in place without re-reading it. */
  detailCacheId: string | null;
  detailExpiresAt: number | null;
  /** IMDb id from the cached payload's external_ids, when TMDB has one. */
  detailImdbId: string | null;
};

// The details fields the progress engines read, extracted in SQL so a
// show's ~100KB cached payload never crosses the wire. Every field carries an
// explicit SQL alias on purpose: inside `db.batch` D1 returns object rows
// keyed by column name, so a bare joined `external_id` collides with the
// show's own `external_id` and shifts every value one slot over.
const slimTmdbDetailFields = {
  detailExternalId: sql<string | null>`${tmdbDetailsCache.externalId}`.as("detail_external_id"),
  detailCacheId: sql<string | null>`${tmdbDetailsCache.id}`.as("detail_cache_id"),
  detailExpiresAt: sql<number | null>`${tmdbDetailsCache.expiresAt}`.as("detail_expires_at"),
  detailImdbId: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.external_ids.imdb_id')`.as(
    "detail_imdb_id",
  ),
  detailStatus: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.status')`.as(
    "detail_status",
  ),
  detailSeasonsJson: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.seasons')`.as(
    "detail_seasons_json",
  ),
  detailLastEpisodeJson: sql<string | null>`coalesce(json_extract(${tmdbDetailsCache.payload}, '$.last_episode_to_air'), json_extract(${tmdbDetailsCache.payload}, '$.lastEpisodeToAir'))`.as(
    "detail_last_episode_json",
  ),
};

type SlimTmdbDetailFieldsRow = {
  detailExternalId: string | null;
  detailCacheId: string | null;
  detailExpiresAt: number | null;
  detailImdbId: string | null;
  detailStatus: string | null;
  detailSeasonsJson: string | null;
  detailLastEpisodeJson: string | null;
};

function parseJsonField(raw: string | null) {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

// Library and Continue reads span many shows. Only three fields from each
// season participate in progress, even when TMDB includes multi-KB synopses.
const progressDetailFields = {
  detailExternalId: slimTmdbDetailFields.detailExternalId,
  detailStatus: slimTmdbDetailFields.detailStatus,
  detailLastEpisodeJson: slimTmdbDetailFields.detailLastEpisodeJson,
  detailSeasonsJson: sql<string | null>`(
    select json_group_array(json_object(
      'seasonNumber', coalesce(json_extract(s.value, '$.seasonNumber'), json_extract(s.value, '$.season_number')),
      'episodeCount', coalesce(json_extract(s.value, '$.episodeCount'), json_extract(s.value, '$.episode_count')),
      'airDate', coalesce(json_extract(s.value, '$.airDate'), json_extract(s.value, '$.air_date'))
    ))
    from json_each(${tmdbDetailsCache.payload}, '$.seasons') s
    where s.type = 'object'
  )`.as("detail_seasons_json"),
};

const showDetailJoin = and(
  eq(tmdbDetailsCache.externalSource, shows.externalSource),
  eq(tmdbDetailsCache.externalId, shows.externalId),
);

function slimDetailPayloadFromFields(
  row: Pick<SlimTmdbDetailFieldsRow,
    "detailExternalId" | "detailStatus" | "detailSeasonsJson" | "detailLastEpisodeJson">,
): unknown {
  if (!row.detailExternalId) return undefined;
  return {
    status: row.detailStatus ?? undefined,
    seasons: parseJsonField(row.detailSeasonsJson),
    last_episode_to_air: parseJsonField(row.detailLastEpisodeJson),
  };
}

// The one-row statement behind loadShowMetadataContext, exposed so write
// paths can ride it inside a db.batch alongside their own reads.
function selectShowMetadataContextRows(showId: string) {
  return db
    .select({ show: shows, ...slimTmdbDetailFields })
    .from(shows)
    .leftJoin(tmdbDetailsCache, showDetailJoin)
    .where(eq(shows.id, showId))
    .limit(1);
}

function showMetadataContextFromRows(
  rows: ReadonlyArray<{ show: typeof shows.$inferSelect } & SlimTmdbDetailFieldsRow>,
): ShowMetadataContext {
  const row = rows[0];
  if (!row) {
    return {
      show: null,
      detailPayload: undefined,
      detailCacheId: null,
      detailExpiresAt: null,
      detailImdbId: null,
    };
  }
  const hasCacheRow = row.detailExternalId !== null;
  return {
    show: row.show,
    detailPayload: slimDetailPayloadFromFields(row),
    detailCacheId: hasCacheRow ? row.detailCacheId : null,
    detailExpiresAt:
      hasCacheRow && typeof row.detailExpiresAt === "number" ? row.detailExpiresAt : null,
    detailImdbId:
      typeof row.detailImdbId === "string" && row.detailImdbId.startsWith("tt")
        ? row.detailImdbId
        : null,
  };
}

async function loadShowMetadataContext(showId: string): Promise<ShowMetadataContext> {
  return showMetadataContextFromRows(await selectShowMetadataContextRows(showId));
}

// Where the user actually stands on a show, derived from their progress rows
// plus the cached TMDB details. Shows without usable metadata report
// releasedCount 0 so the state machine knows not to judge.
function computeShowProgressFactsFromContext(
  context: ShowMetadataContext,
  progressRows: ReadonlyArray<{ seasonNumber: number; episodeNumber: number }>,
): ShowProgressFacts {
  if (!context.show || context.show.externalSource !== "tmdb") {
    return {
      hasWatchedAny: false,
      hasReleasedAfterFrontier: false,
      isEnded: false,
      gapEpisodes: [],
      releasedCount: 0,
    };
  }
  const payload = context.detailPayload;
  return computeShowProgressFacts({
    watchedEpisodes: progressRows,
    seasons: readSeasonSummaries(payload),
    isEnded: isShowEnded(payload),
    lastAiredEpisode: readLastAiredEpisode(payload),
  });
}

async function loadShowProgressFacts(
  userId: string,
  showId: string,
  context?: ShowMetadataContext,
): Promise<ShowProgressFacts> {
  const resolved = context ?? (await loadShowMetadataContext(showId));
  if (!resolved.show || resolved.show.externalSource !== "tmdb") {
    return computeShowProgressFactsFromContext(resolved, []);
  }
  const progressRows = await selectEpisodeProgressPositions(userId, showId);
  return computeShowProgressFactsFromContext(resolved, progressRows);
}

async function upsertWatchStatus(
  userId: string,
  showId: string,
  status: WatchStatus,
  updatedAt: number,
) {
  await db
    .insert(watchStates)
    .values({
      id: createId("state"),
      userId,
      showId,
      status,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: [watchStates.userId, watchStates.showId],
      set: {
        status,
        updatedAt,
      },
    });
}

// After any episode-progress change, recompute the show's watch status via
// the shared state machine in lib/watchStatusTransitions: marking episodes
// resumes watchlist/paused/dropped/untracked shows into the watch tier, and
// the tier itself (watching / caught_up / finished) always re-resolves from
// the release frontier; unmarking re-resolves the tier but never resurrects
// watchlist/paused/dropped and never creates a status where none existed.
// Callers that already hold the show's metadata pass it so the state row and
// progress rows come back in a single round trip.
async function syncWatchStateAfterEpisodeChange(
  userId: string,
  showId: string,
  updatedAt: number,
  direction: "marked" | "unmarked",
  context?: ShowMetadataContext,
) {
  const stateQuery = db
    .select()
    .from(watchStates)
    .where(and(eq(watchStates.userId, userId), eq(watchStates.showId, showId)))
    .limit(1);

  let currentStatus: LegacyWatchStatus | null;
  let facts: ShowProgressFacts = {
    hasWatchedAny: direction === "marked",
    hasReleasedAfterFrontier: true,
    isEnded: false,
    gapEpisodes: [],
    releasedCount: 0,
  };
  if (context) {
    const [stateRows, progressRows] = await db.batch([
      stateQuery,
      db
        .select({
          seasonNumber: episodeProgress.seasonNumber,
          episodeNumber: episodeProgress.episodeNumber,
        })
        .from(episodeProgress)
        .where(and(eq(episodeProgress.userId, userId), eq(episodeProgress.showId, showId))),
    ]);
    currentStatus = (stateRows[0]?.status ?? null) as LegacyWatchStatus | null;
    facts = computeShowProgressFactsFromContext(context, progressRows);
  } else {
    const stateRows = await stateQuery;
    currentStatus = (stateRows[0]?.status ?? null) as LegacyWatchStatus | null;
    try {
      facts = await loadShowProgressFacts(userId, showId);
    } catch {
      // Status refinement is best-effort; the progress write already succeeded.
    }
  }
  if (direction === "marked" && !facts.hasWatchedAny) {
    // The progress write can outrun replication of the read above; a mark
    // always implies at least one watched episode.
    facts = { ...facts, hasWatchedAny: true };
  }

  const status = resolveStatusAfterEpisodeChange({
    direction,
    currentStatus,
    facts,
  });
  if (!status || status === currentStatus) {
    return;
  }

  await upsertWatchStatus(userId, showId, status, updatedAt);
}

// Details payload for a status change, from the slim context the caller
// already holds: a cached row — fresh or expired — is used as-is (an expired
// one refreshes in the background so the response never waits on TMDB); only
// a show with no cached details at all fetches inline, because there is
// nothing else to backfill from. A failed inline fetch yields null, which the
// caller treats as "no metadata".
async function resolveStatusChangeDetailPayload(
  context: ShowMetadataContext,
  now: number,
): Promise<unknown> {
  const show = context.show;
  if (!show) return null;
  const freshness = classifyCachedDetailFreshness(context, now);
  if (freshness !== "missing") {
    if (freshness === "stale" && context.detailCacheId) {
      deferBackgroundWork(
        fetchAndCacheShowDetails(show, { id: context.detailCacheId }),
        "status-change details refresh",
      );
    }
    return context.detailPayload;
  }
  try {
    return await fetchAndCacheShowDetails(show);
  } catch {
    return null;
  }
}

type EpisodeProgressPositionRow = { seasonNumber: number; episodeNumber: number };

function selectEpisodeProgressPositions(userId: string, showId: string) {
  return db
    .select({
      seasonNumber: episodeProgress.seasonNumber,
      episodeNumber: episodeProgress.episodeNumber,
    })
    .from(episodeProgress)
    .where(and(eq(episodeProgress.userId, userId), eq(episodeProgress.showId, showId)));
}

type BackfillReleasedEpisodesResult = {
  marked: number;
  /**
   * The user's progress rows after the write (existing + backfilled), so the
   * caller can resolve the watch tier without re-reading the table. Null when
   * the backfill bailed before reading progress.
   */
  progressRows: EpisodeProgressPositionRow[] | null;
  /** The details payload the backfill acted on (fresh, stale, or just fetched). */
  detailPayload: unknown;
};

// Marking a show finished (or catching up "to here") is a statement about a
// whole stretch of the show, so the server backfills every released-but-
// unwatched episode into progress and the diary in the same request. This
// used to live in the client, where it needed one season-details round trip
// per season and silently died on any failure — the reason completed shows
// kept showing up with no watched episodes, empty diaries, and missing watch
// stats. `upTo` caps the backfill at an episode (inclusive) for the
// "mark watched up to here" flow; omitted, it covers every released episode.
async function backfillReleasedEpisodes(
  userId: string,
  showId: string,
  now: number,
  options: {
    upTo?: { seasonNumber: number; episodeNumber: number };
    /** Show + slim details the caller already loaded (saves the re-read). */
    context?: ShowMetadataContext;
    /** Progress rows the caller already loaded alongside the context. */
    existingProgress?: EpisodeProgressPositionRow[];
  } = {},
): Promise<BackfillReleasedEpisodesResult> {
  const { upTo } = options;
  const context = options.context ?? (await loadShowMetadataContext(showId));
  const show = context.show;
  if (!show || show.externalSource !== "tmdb") {
    return {
      marked: 0,
      progressRows: options.existingProgress ?? null,
      detailPayload: context.detailPayload,
    };
  }
  const payload = await resolveStatusChangeDetailPayload(context, now);
  const seasons = readSeasonSummaries(payload);
  if (seasons.length === 0) {
    return { marked: 0, progressRows: options.existingProgress ?? null, detailPayload: payload };
  }
  const released = listReleasedEpisodes({
    seasons,
    isEnded: isShowEnded(payload),
    lastAiredEpisode: readLastAiredEpisode(payload),
  }).filter(
    (episode) =>
      !upTo ||
      episode.seasonNumber < upTo.seasonNumber ||
      (episode.seasonNumber === upTo.seasonNumber &&
        episode.episodeNumber <= upTo.episodeNumber),
  );
  if (released.length === 0) {
    return { marked: 0, progressRows: options.existingProgress ?? null, detailPayload: payload };
  }

  const existing =
    options.existingProgress ?? (await selectEpisodeProgressPositions(userId, showId));
  const watchedKeys = new Set(
    existing.map((row) => `${row.seasonNumber}:${row.episodeNumber}`),
  );
  const missing = released.filter(
    (episode) => !watchedKeys.has(`${episode.seasonNumber}:${episode.episodeNumber}`),
  );
  if (missing.length === 0) {
    return { marked: 0, progressRows: existing, detailPayload: payload };
  }

  // Episode titles come from whatever season cache is already warm; a cold
  // season just means null titles on the diary rows.
  const seasonNumbers = Array.from(new Set(missing.map((episode) => episode.seasonNumber)));
  const cachedSeasons = await readSeasonCacheEntries(
    seasonNumbers.map((seasonNumber) => ({ externalId: show.externalId, seasonNumber })),
  );
  const titleFor = (episode: { seasonNumber: number; episodeNumber: number }) =>
    findCachedSeasonEpisode(
      cachedSeasons.get(seasonCacheKey(show.externalId, episode.seasonNumber))?.payload,
      episode.episodeNumber,
    )?.name ?? null;

  // Diary contract: the backfill logs each newly watched episode (so the log
  // page and stats register the completion) but never fans out to follower
  // feeds — one tap must not post hundreds of feed items. All chunks ride a
  // single db.batch so a 100-episode show is one D1 round trip, not ~30.
  const backfillStatements = [
    ...chunkForSqlParams(missing, 6, 80).map((chunk) =>
      db
        .insert(episodeProgress)
        .values(
          chunk.map((episode) => ({
            id: createId("episode"),
            userId,
            showId,
            seasonNumber: episode.seasonNumber,
            episodeNumber: episode.episodeNumber,
            watchedAt: now,
          })),
        )
        .onConflictDoNothing({
          target: [
            episodeProgress.userId,
            episodeProgress.showId,
            episodeProgress.seasonNumber,
            episodeProgress.episodeNumber,
          ],
        }),
    ),
    ...chunkForSqlParams(missing, 8, 80).map((chunk) =>
      db.insert(watchLogs).values(
        chunk.map((episode) => ({
          id: createId("log"),
          userId,
          showId,
          watchedAt: now,
          note: null,
          seasonNumber: episode.seasonNumber,
          episodeNumber: episode.episodeNumber,
          episodeTitle: titleFor(episode),
          createdAt: now,
        })),
      ),
    ),
  ];
  if (backfillStatements.length > 0) {
    await db.batch(
      backfillStatements as [
        (typeof backfillStatements)[number],
        ...(typeof backfillStatements)[number][],
      ],
    );
  }
  return {
    marked: missing.length,
    progressRows: mergeEpisodeProgressRows(existing, missing),
    detailPayload: payload,
  };
}

async function readShowSeasonSummaries(showId: string, context?: ShowMetadataContext) {
  const resolved = context ?? (await loadShowMetadataContext(showId));
  if (!resolved.show || resolved.show.externalSource !== "tmdb") return null;
  const seasons = readSeasonSummaries(resolved.detailPayload);
  return seasons.length > 0 ? seasons : null;
}

// A mark may only land on an episode we can prove exists: either the season
// metadata contains it, or a release event names it (covers fresh episodes
// that TMDB's cached counts lag on). Shows without metadata stay
// unrestricted. Without this, repeated marks used to walk progress into
// announced-but-empty seasons (e.g. a Severance S3 with zero episodes).
async function assertEpisodeExistsForMark(
  showId: string,
  seasonNumber: number,
  episodeNumber: number,
  context?: ShowMetadataContext,
) {
  const seasons = await readShowSeasonSummaries(showId, context);
  if (!seasons) return;
  if (isEpisodeVerified({ seasonNumber, episodeNumber }, seasons)) return;
  const eventRows = await db
    .select()
    .from(releaseEvents)
    .where(
      and(
        eq(releaseEvents.showId, showId),
        eq(releaseEvents.seasonNumber, seasonNumber),
        eq(releaseEvents.episodeNumber, episodeNumber),
      ),
    )
    .limit(1);
  if (eventRows[0]) return;
  throw new ApiError(
    400,
    "episode_not_available",
    `Season ${seasonNumber} episode ${episodeNumber} isn't in this show's episode list yet`,
  );
}

async function insertEpisodeProgressOnce(args: {
  userId: string;
  showId: string;
  seasonNumber: number;
  episodeNumber: number;
  watchedAt: number;
}) {
  const rows = await db
    .insert(episodeProgress)
    .values({
      id: createId("episode"),
      userId: args.userId,
      showId: args.showId,
      seasonNumber: args.seasonNumber,
      episodeNumber: args.episodeNumber,
      watchedAt: args.watchedAt,
    })
    .onConflictDoNothing({
      target: [
        episodeProgress.userId,
        episodeProgress.showId,
        episodeProgress.seasonNumber,
        episodeProgress.episodeNumber,
      ],
    })
    .returning({ id: episodeProgress.id });

  return rows.length > 0;
}

// Diary contract: every deliberate "watched" action produces a watch log,
// and undoing the mark removes the log it created. Only note-less logs are
// auto-managed — once a user writes a note the log is their content and
// survives progress changes. Bulk (season) marks log without fanning out to
// follower feeds, so a 22-episode backfill doesn't post 22 feed items.
async function createEpisodeWatchLog(args: {
  userId: string;
  showId: string;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle?: string | null;
  watchedAt: number;
  fanOutToFeeds: boolean;
}) {
  const logId = createId("log");
  await db.insert(watchLogs).values({
    id: logId,
    userId: args.userId,
    showId: args.showId,
    watchedAt: args.watchedAt,
    note: null,
    seasonNumber: args.seasonNumber,
    episodeNumber: args.episodeNumber,
    episodeTitle: args.episodeTitle ?? null,
    createdAt: args.watchedAt,
  });
  if (args.fanOutToFeeds) {
    // Follower feeds don't gate the response; the writer's own row lands in
    // the same batch moments later.
    deferBackgroundWork(
      addFeedForFollowers(args.userId, "log", logId, args.showId, args.watchedAt),
      "watch log feed fan-out",
    );
  }
  return logId;
}

// Only plain auto-created logs are subject to the diary contract's
// auto-delete. Anything the user invested in — a note, a per-viewing rating
// or reaction, a rewatch entry, a backdated/approximate date — is their
// history and must survive progress changes (unmark, re-mark, season
// unmark). This is what lets one episode keep three logged viewings.
function isAutoManagedWatchLogCondition() {
  return [
    isNull(watchLogs.note),
    isNull(watchLogs.rating),
    isNull(watchLogs.reaction),
    eq(watchLogs.isRewatch, false),
    eq(watchLogs.datePrecision, "exact"),
  ];
}

// One statement that removes the plain auto-logs for an episode (or a whole
// season) and reports which ids went, so the unmark paths can batch it with
// their progress delete and clean the feed up afterwards.
function deletePlainEpisodeWatchLogsStatement(args: {
  userId: string;
  showId: string;
  seasonNumber: number;
  episodeNumber?: number;
}) {
  const conditions = [
    eq(watchLogs.userId, args.userId),
    eq(watchLogs.showId, args.showId),
    eq(watchLogs.seasonNumber, args.seasonNumber),
    ...isAutoManagedWatchLogCondition(),
  ];
  if (typeof args.episodeNumber === "number") {
    conditions.push(eq(watchLogs.episodeNumber, args.episodeNumber));
  }
  return db
    .delete(watchLogs)
    .where(and(...conditions))
    .returning({ id: watchLogs.id });
}

async function deleteFeedItemsForWatchLogs(logIds: ReadonlyArray<string>) {
  if (logIds.length === 0) return;
  const statements = chunkForSqlParams([...logIds], 1, 80).map((chunk) =>
    db.delete(feedItems).where(and(eq(feedItems.type, "log"), inArray(feedItems.targetId, chunk))),
  );
  await db.batch(statements as [(typeof statements)[number], ...(typeof statements)[number][]]);
}

const WATCH_LOG_DATE_PRECISIONS = ["exact", "day", "month", "year", "unknown"] as const;
type WatchLogDatePrecision = (typeof WATCH_LOG_DATE_PRECISIONS)[number];

const WATCHED_ON_SHAPES: Record<string, WatchLogDatePrecision> = {
  day: "day",
  month: "month",
  year: "year",
};

// Resolve a client-supplied viewing date into the stored triple:
//   watchedAt (ms sort key) + watchedOn (calendar text) + datePrecision.
// - exact: full timestamp, defaults to now, clamped out of the future
// - day/month/year: watchedOn like "2019-07-04" / "2019-07" / "2019";
//   watchedAt becomes UTC noon at the start of that period so ordering is
//   stable and no timezone can shift the displayed calendar date
// - unknown: the user can't place the viewing; watchedAt is just "now" so
//   the entry sorts where it was logged
function resolveWatchLogDate(
  input: {
    watchedAt?: number;
    watchedOn?: string | null;
    datePrecision?: WatchLogDatePrecision;
    // Client's `-new Date().getTimezoneOffset()`; decides whose "today" a
    // backdated day is checked against. Absent on older builds.
    utcOffsetMinutes?: number | null;
  },
  now: number,
): { watchedAt: number; watchedOn: string | null; datePrecision: WatchLogDatePrecision } {
  const watchedOn = input.watchedOn?.trim() || null;

  let precision = input.datePrecision;
  if (!precision) {
    if (!watchedOn) {
      precision = "exact";
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(watchedOn)) {
      precision = "day";
    } else if (/^\d{4}-\d{2}$/.test(watchedOn)) {
      precision = "month";
    } else if (/^\d{4}$/.test(watchedOn)) {
      precision = "year";
    } else {
      throw new ApiError(400, "invalid_watched_on", "Use YYYY-MM-DD, YYYY-MM, or YYYY");
    }
  }

  if (precision === "exact" || precision === "unknown") {
    if (watchedOn) {
      throw new ApiError(400, "invalid_watched_on", `watchedOn doesn't apply to ${precision} dates`);
    }
    const watchedAt =
      precision === "exact" && typeof input.watchedAt === "number"
        ? Math.min(input.watchedAt, now)
        : now;
    return { watchedAt, watchedOn: null, datePrecision: precision };
  }

  if (!watchedOn) {
    throw new ApiError(400, "invalid_watched_on", `A ${precision} date needs watchedOn`);
  }
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(watchedOn);
  if (!match) {
    throw new ApiError(400, "invalid_watched_on", "Use YYYY-MM-DD, YYYY-MM, or YYYY");
  }
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : null;
  const day = match[3] ? Number(match[3]) : null;
  const shape = day != null ? "day" : month != null ? "month" : "year";
  if (WATCHED_ON_SHAPES[shape] !== precision) {
    throw new ApiError(400, "invalid_watched_on", `watchedOn "${watchedOn}" doesn't match ${precision} precision`);
  }
  if (year < 1900 || month === 0 || (month != null && month > 12)) {
    throw new ApiError(400, "invalid_watched_on", "That date is out of range");
  }
  const watchedAt = Date.UTC(year, (month ?? 1) - 1, day ?? 1, 12, 0, 0, 0);
  if (day != null) {
    // Reject impossible days (e.g. Feb 30) — Date.UTC would roll them over.
    const check = new Date(watchedAt);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month! - 1 || check.getUTCDate() !== day) {
      throw new ApiError(400, "invalid_watched_on", "That day doesn't exist");
    }
  }
  // Compare calendar periods, not the UTC-noon sort key: "today" logged at
  // breakfast in Auckland is already tomorrow's noon on the UTC worker clock.
  if (isCalendarPeriodAfterLocalToday(watchedOn, now, input.utcOffsetMinutes)) {
    throw new ApiError(400, "invalid_watched_on", "A viewing can't be in the future");
  }
  return { watchedAt, watchedOn, datePrecision: precision };
}

function getProfileVisibility(user: typeof users.$inferSelect) {
  return resolveProfileVisibility(user.profileVisibility);
}

function toShowPreview(show: typeof shows.$inferSelect) {
  return {
    _id: show.id,
    title: show.title,
    posterUrl: show.posterUrl,
    year: show.year,
  };
}

// ─── Read-side watch-status reconciliation ───
//
// Stored `watch_states.status` drifts: a caught_up show gets a new episode, a
// finished show is revived, a legacy "completed" row was never migrated. The
// continue loader corrects rows as it builds candidates; without this shared
// pass every other reader (show page, library grid, library counts,
// notification audience) would echo the stale row and disagree with it.
//
// Budget: re-deriving a status needs the show's slim TMDB details plus the
// user's progress rows for it, so a whole-library read caps the pass at the
// WATCH_STATUS_RECONCILE_CAP most recently updated rows in the auto-managed
// tier (watching / caught_up / finished / legacy completed). Divergence
// concentrates in the shows a user is actively on, which is exactly that
// slice; older rows are trusted as stored until a narrower read (the show
// page) or the continue loader reaches them. User-intent statuses
// (watchlist / paused / dropped) are never touched.
const WATCH_STATUS_RECONCILE_CAP = 150;
const WATCH_STATUS_RECONCILABLE_VALUES = ["watching", "caught_up", "finished", "completed"] as const;
// Divergences are persisted off the response path, one bounded batch per read.
const WATCH_STATUS_RECONCILE_WRITE_CAP = 25;

type WatchStateRowLike = ReconcilableWatchState & Record<string, unknown>;

// A read may finish after a user pauses or drops a show. Compare the
// original status AND activity timestamp so a late correction cannot undo
// their action or bump the row in recency order. Includes legacy completed.
function statusCorrection(id: string, from: string, to: WatchStatus, updatedAt: number) {
  return db
    .update(watchStates)
    .set({ status: to })
    .where(and(
      eq(watchStates.id, id),
      eq(watchStates.updatedAt, updatedAt),
      sql`${watchStates.status} = ${from}`,
    ));
}

// An indexed backwards seek per show replaces a transfer of the viewer's
// full episode history. The frontier is the furthest episode in series
// order, independent of timestamps, rewatches and earlier gaps.
function selectTierFacts(userId: string, ids: string[]) {
  return db
    .select({
      id: shows.id,
      source: shows.externalSource,
      ...progressDetailFields,
      latest: sql<string | null>`(
        select json_array(${episodeProgress.seasonNumber}, ${episodeProgress.episodeNumber})
        from ${episodeProgress}
        where ${episodeProgress.userId} = ${userId} and ${episodeProgress.showId} = ${shows.id}
        order by ${episodeProgress.seasonNumber} desc, ${episodeProgress.episodeNumber} desc
        limit 1
      )`.as("latest_position"),
    })
    .from(shows)
    .leftJoin(tmdbDetailsCache, showDetailJoin)
    .where(inArray(shows.id, ids));
}

async function readReconciledWatchStatuses<Row extends WatchStateRowLike>(
  userId: string,
  rows: Row[],
): Promise<{ rows: Row[]; changes: Array<{ id: string; from: string; to: WatchStatus }> }> {
  const candidates = selectWatchStatesToReconcile(rows, WATCH_STATUS_RECONCILE_CAP);
  if (candidates.length === 0) {
    return { rows, changes: [] };
  }
  const showIds = Array.from(new Set(candidates.map((row) => row.showId)));
  const statements = chunkForSqlParams(showIds, 1, 89).map((chunk) => selectTierFacts(userId, chunk));
  const results = await db.batch(
    statements as [(typeof statements)[number], ...(typeof statements)[number][]],
  );
  const byId = new Map(results.flat().map((row) => [row.id, row]));
  const plan = planWatchStatusReconciliation(rows, (row) => {
    const show = byId.get(row.showId);
    if (!show) return null;
    const payload = show.source === "tmdb" ? slimDetailPayloadFromFields(show) : undefined;
    const latest = parseJsonField(show.latest) as [number, number] | undefined;
    return computeWatchTierFacts({
      seasons: readSeasonSummaries(payload),
      isEnded: isShowEnded(payload),
      lastAiredEpisode: readLastAiredEpisode(payload),
    }, latest ? { seasonNumber: latest[0], episodeNumber: latest[1] } : null);
  });

  if (plan.changes.length > 0) {
    const writeBackStatements = plan.changes
      .slice(0, WATCH_STATUS_RECONCILE_WRITE_CAP)
      .map((change) => statusCorrection(change.id, change.from, change.to, change.updatedAt));
    deferBackgroundWork(
      db.batch(
        writeBackStatements as [
          (typeof writeBackStatements)[number],
          ...(typeof writeBackStatements)[number][],
        ],
      ),
      "watch status read reconciliation",
    );
  }

  return {
    rows: plan.rows,
    changes: plan.changes.map((change) => ({ id: change.id, from: change.from, to: change.to })),
  };
}

async function getWatchStateShowPreviews(userId: string, status: "watching" | "watchlist") {
  // "Currently watching" spans the active tier: shows mid-backlog and shows
  // the user is caught up on both count as being watched.
  const statuses: string[] =
    status === "watching" ? ["watching", "caught_up"] : [status];
  const stateRows = await db
    .select()
    .from(watchStates)
    .where(
      and(
        eq(watchStates.userId, userId),
        inArray(watchStates.status, statuses as Array<typeof watchStates.$inferSelect.status>),
      ),
    )
    .orderBy(desc(watchStates.updatedAt))
    .limit(12);

  if (stateRows.length === 0) {
    return [];
  }

  const showRows = await db
    .select()
    .from(shows)
    .where(inArray(shows.id, stateRows.map((row) => row.showId)));
  const showById = new Map(showRows.map((show) => [show.id, show] as const));

  return stateRows
    .map((row) => showById.get(row.showId))
    .filter((show): show is typeof shows.$inferSelect => Boolean(show))
    .map(toShowPreview);
}

async function getUserLibraryCounts(userId: string) {
  const [watchStateRows, reviewCountRows, listCountRows, recentTierRows] = await db.batch([
    db
      .select({ status: watchStates.status, value: count() })
      .from(watchStates)
      .where(eq(watchStates.userId, userId))
      .groupBy(watchStates.status),
    db
      .select({ value: count() })
      .from(reviews)
      .where(eq(reviews.authorId, userId)),
    db
      .select({ value: count() })
      .from(lists)
      .where(eq(lists.ownerId, userId)),
    // The rows the library-wide reconciliation budget is spent on (see
    // WATCH_STATUS_RECONCILE_CAP); the same slice the library grid corrects,
    // so its filter counts and these totals agree.
    db
      .select()
      .from(watchStates)
      .where(
        and(
          eq(watchStates.userId, userId),
          inArray(watchStates.status, WATCH_STATUS_RECONCILABLE_VALUES as any),
        ),
      )
      .orderBy(desc(watchStates.updatedAt))
      .limit(WATCH_STATUS_RECONCILE_CAP),
  ]);

  const watchCounts = new Map<string, number>(
    watchStateRows.map((row) => [row.status as string, Number(row.value ?? 0)] as const),
  );
  // Stored statuses can lag reality (a new episode since the row was written,
  // a show ending); move each corrected row between buckets so the counts
  // match what the show page and library grid will actually say.
  const { changes } = await readReconciledWatchStatuses(userId, recentTierRows);
  for (const change of changes) {
    watchCounts.set(change.from, Math.max(0, (watchCounts.get(change.from) ?? 0) - 1));
    watchCounts.set(change.to, (watchCounts.get(change.to) ?? 0) + 1);
  }

  const caughtUp = watchCounts.get("caught_up") ?? 0;
  // Unmigrated legacy rows count toward finished until a read reconciles them.
  const finished = (watchCounts.get("finished") ?? 0) + (watchCounts.get("completed") ?? 0);
  return {
    reviews: Number(reviewCountRows[0]?.value ?? 0),
    lists: Number(listCountRows[0]?.value ?? 0),
    watchlist: watchCounts.get("watchlist") ?? 0,
    watching: watchCounts.get("watching") ?? 0,
    caughtUp,
    finished,
    paused: watchCounts.get("paused") ?? 0,
    // Old clients read "completed"; the closest equivalent is everything the
    // user has watched through (caught up or finished).
    completed: caughtUp + finished,
    dropped: watchCounts.get("dropped") ?? 0,
    total: watchStateRows.reduce((sum, row) => sum + Number(row.value ?? 0), 0),
  };
}

async function buildUserProfile(
  profileUser: typeof users.$inferSelect,
  viewer: typeof users.$inferSelect | null,
) {
  const viewerId = viewer?.id ?? null;
  const isOwnProfile = viewerId === profileUser.id;

  // Relationship facts come from point lookups and one aggregated join —
  // never from loading either side's full follow graph. The block check
  // rides the same wave: its answer only decides whether the rest is
  // returned, so the point lookups don't wait on it.
  const viewerFollowsAlias = alias(follows, "viewer_follows");
  const hasRelationship = Boolean(viewerId) && !isOwnProfile;
  const [
    block,
    isFollowingRows,
    followsViewerRows,
    pendingRequestRows,
    mutualRows,
    contactRows,
    mutualPreviewEdges,
  ] =
    viewerId && hasRelationship
      ? await Promise.all([
          getBlockStatus(viewerId, profileUser.id),
          db
            .select({ id: follows.id })
            .from(follows)
            .where(and(eq(follows.followerId, viewerId), eq(follows.followeeId, profileUser.id)))
            .limit(1),
          db
            .select({ id: follows.id })
            .from(follows)
            .where(and(eq(follows.followerId, profileUser.id), eq(follows.followeeId, viewerId)))
            .limit(1),
          db
            .select({ id: followRequests.id })
            .from(followRequests)
            .where(
              and(
                eq(followRequests.requesterId, viewerId),
                eq(followRequests.targetId, profileUser.id),
              ),
            )
            .limit(1),
          db
            .select({ value: sql<number>`count(*)` })
            .from(follows)
            .innerJoin(
              viewerFollowsAlias,
              and(
                eq(viewerFollowsAlias.followeeId, follows.followerId),
                eq(viewerFollowsAlias.followerId, viewerId),
              ),
            )
            .where(eq(follows.followeeId, profileUser.id)),
          db
            .select({ id: contactSyncEntries.id })
            .from(contactSyncEntries)
            .where(
              and(
                eq(contactSyncEntries.ownerId, viewerId),
                eq(contactSyncEntries.matchedUserId, profileUser.id),
              ),
            )
            .limit(1),
          // Mutuals are people the viewer follows, and blocking removes the
          // follow edge in both directions, so the preview needs no extra
          // block filtering — the user rows join straight in.
          db
            .select({ user: users })
            .from(follows)
            .innerJoin(
              viewerFollowsAlias,
              and(
                eq(viewerFollowsAlias.followeeId, follows.followerId),
                eq(viewerFollowsAlias.followerId, viewerId),
              ),
            )
            .innerJoin(users, eq(users.id, follows.followerId))
            .where(eq(follows.followeeId, profileUser.id))
            .orderBy(desc(follows.createdAt))
            .limit(3),
        ])
      : [await getBlockStatus(viewerId, profileUser.id), [], [], [], [], [], []];
  // Someone who blocked the viewer simply doesn't exist for them.
  if (block.hasBlockedViewer) {
    return null;
  }

  const isFollowing = isFollowingRows.length > 0;
  const profileFollowsViewer = followsViewerRows.length > 0;
  const hasPendingRequest = pendingRequestRows.length > 0;
  const mutualCount = Number(mutualRows[0]?.value ?? 0);
  const inContacts = contactRows.length > 0;

  const mutualPreview = mutualPreviewEdges.map(({ user: row }) => ({
    _id: row.id,
    displayName: row.displayName ?? row.name ?? null,
    username: row.username ?? null,
    avatarUrl: row.avatarUrl ?? row.image ?? null,
  }));

  const relationship = viewerId
    ? {
        inContacts,
        isFollowing,
        followsYou: profileFollowsViewer,
        isMutualFollow: isFollowing && profileFollowsViewer,
        mutualCount,
        mutualPreview,
        hasPendingRequest,
        blockedByViewer: block.blockedByViewer,
      }
    : null;

  const viewContext = { isOwnProfile, viewerFollowsProfile: isFollowing };
  // Private accounts hide every content surface from non-followers; a block
  // by the viewer hides everything too and the client renders an unblock
  // state instead.
  const contentLocked =
    block.blockedByViewer ||
    !canViewPrivateProfileContent(profileUser.isPrivate, viewContext);

  const visibility = getProfileVisibility(profileUser);
  const permissions = contentLocked
    ? { favorites: false, currentlyWatching: false, watchlist: false }
    : {
        favorites: canViewProfileSection(visibility.favorites, viewContext),
        currentlyWatching: canViewProfileSection(visibility.currentlyWatching, viewContext),
        watchlist: canViewProfileSection(visibility.watchlist, viewContext),
      };

  if (contentLocked) {
    return {
      user: toClientUser(profileUser),
      avatarUrl: profileUser.avatarUrl ?? profileUser.image ?? null,
      memberSince: profileUser.createdAt,
      counts: {
        followers: profileUser.countsFollowers ?? 0,
        following: profileUser.countsFollowing ?? 0,
        reviews: null,
        lists: null,
        shows: null,
        completed: null,
        watching: null,
        watchlist: null,
      },
      averageRating: null,
      permissions,
      contentLocked: true,
      relationship,
      favoriteShows: [],
      favoriteGenres: [],
      currentlyWatching: [],
      watchlistPreview: [],
      topRated: [],
    };
  }

  // Every section below is independent — one parallel wave instead of the
  // old six serial round trips (profile is a top-3 screen).
  const favoriteShowIds = permissions.favorites ? profileUser.favoriteShowIds ?? [] : [];
  const [
    ratingAggRows,
    favoriteShowRows,
    topRatedRows,
    currentlyWatching,
    watchlistPreview,
    libraryCounts,
  ] = await Promise.all([
    db
      .select({
        average: sql<number | null>`avg(${reviews.rating})`,
        total: sql<number>`count(*)`,
      })
      .from(reviews)
      .where(eq(reviews.authorId, profileUser.id)),
    favoriteShowIds.length > 0
      ? db.select().from(shows).where(inArray(shows.id, favoriteShowIds))
      : Promise.resolve([] as (typeof shows.$inferSelect)[]),
    // Reviews whose show is gone were dropped from the tiles anyway, so the
    // join replaces the old review-then-shows pair of round trips.
    db
      .select({
        reviewId: reviews.id,
        rating: reviews.rating,
        showId: shows.id,
        title: shows.title,
        posterUrl: shows.posterUrl,
      })
      .from(reviews)
      .innerJoin(shows, eq(shows.id, reviews.showId))
      .where(eq(reviews.authorId, profileUser.id))
      .orderBy(desc(reviews.rating), desc(reviews.createdAt))
      .limit(12),
    permissions.currentlyWatching ? getWatchStateShowPreviews(profileUser.id, "watching") : [],
    permissions.watchlist ? getWatchStateShowPreviews(profileUser.id, "watchlist") : [],
    getUserLibraryCounts(profileUser.id),
  ]);
  const averageRating =
    Number(ratingAggRows[0]?.total ?? 0) > 0 && ratingAggRows[0]?.average != null
      ? Number(Number(ratingAggRows[0].average).toFixed(1))
      : null;
  const favoriteShowById = new Map(favoriteShowRows.map((show) => [show.id, show] as const));
  const favoriteShows = favoriteShowIds
    .map((showId) => favoriteShowById.get(showId))
    .filter((show): show is typeof shows.$inferSelect => Boolean(show))
    .map(toShowPreview);

  return {
    user: toClientUser(profileUser),
    avatarUrl: profileUser.avatarUrl ?? profileUser.image ?? null,
    memberSince: profileUser.createdAt,
    counts: {
      followers: profileUser.countsFollowers ?? 0,
      following: profileUser.countsFollowing ?? 0,
      reviews: libraryCounts.reviews,
      lists: libraryCounts.lists,
      shows: libraryCounts.total,
      completed: libraryCounts.completed,
      caughtUp: libraryCounts.caughtUp,
      finished: libraryCounts.finished,
      paused: libraryCounts.paused,
      watching: permissions.currentlyWatching ? libraryCounts.watching : null,
      watchlist: permissions.watchlist ? libraryCounts.watchlist : null,
    },
    averageRating,
    permissions,
    contentLocked: false,
    relationship,
    favoriteShows,
    favoriteGenres: permissions.favorites ? profileUser.favoriteGenres ?? [] : [],
    currentlyWatching,
    watchlistPreview,
    topRated: topRatedRows,
  };
}

// Keep the full tracked set for stale-show reporting, but read cached
// provider data only for shows that actually have events in the window.
async function loadCalendarSources(showIds: string[], today: string, limit: number) {
  const [rows, showRows, staleShowIds] = await Promise.all([
    readUpcomingReleaseEventsForShows(showIds, getDateOnlyStartTimestamp(today), limit),
    queryInChunks(showIds, (chunk) =>
      db.select({
        id: shows.id,
        externalSource: shows.externalSource,
        externalId: shows.externalId,
        title: shows.title,
        posterUrl: shows.posterUrl,
        backdropUrl: shows.backdropUrl,
      }).from(shows).where(inArray(shows.id, chunk)),
    ),
    getStaleReleaseShowIds(showIds),
  ]);
  const eventsByShowId = new Map<string, Array<typeof releaseEvents.$inferSelect>>();
  for (const row of rows) {
    const events = eventsByShowId.get(row.showId) ?? [];
    events.push(row);
    eventsByShowId.set(row.showId, events);
  }

  const providerRows = await getTmdbProviderRows(
    showRows
      .filter((show) => show.externalSource === "tmdb" && eventsByShowId.has(show.id))
      .map((show) => show.externalId),
  );
  const providers = new Map(
    providerRows.map((row) => [row.externalId, extractTmdbReleaseProviders(row.payload)]),
  );
  const stale = new Set(staleShowIds);
  const sources: ReleaseCalendarShowSource[] = showRows.map((show) => ({
    _id: show.id,
    title: show.title,
    posterUrl: show.posterUrl,
    backdropUrl: show.backdropUrl,
    providers: show.externalSource === "tmdb" ? providers.get(show.externalId) ?? [] : [],
    events: (eventsByShowId.get(show.id) ?? []).map(({ id: _id, ...event }) => event),
    isStale: stale.has(show.id),
  }));
  return { sources, staleShowIds };
}

function mergeUniqueShowIds(...groups: Array<string[] | null | undefined>) {
  return Array.from(
    new Set(
      groups
        .flatMap((group) => group ?? [])
        .map((showId) => showId.trim())
        .filter((showId) => showId.length > 0),
    ),
  );
}

// Only US availability and original networks feed the resolver. Keep
// the presence bit separate: an empty results object rules a service out,
// whereas a cold ingest without any provider data must keep the show.
async function getTmdbProviderRows(tmdbExternalIds: string[]) {
  const rows = await queryInChunks(tmdbExternalIds, (chunk) =>
    db
      .select({
        externalId: tmdbDetailsCache.externalId,
        networksJson: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.networks')`,
        hasResults: sql<number>`coalesce(
          json_type(${tmdbDetailsCache.payload}, '$."watch/providers".results'),
          json_type(${tmdbDetailsCache.payload}, '$.watchProviders.results'),
          json_type(${tmdbDetailsCache.payload}, '$.watch_providers.results')
        ) = 'object'`,
        usProvidersJson: sql<string | null>`coalesce(
          json_extract(${tmdbDetailsCache.payload}, '$."watch/providers".results.US'),
          json_extract(${tmdbDetailsCache.payload}, '$.watchProviders.results.US'),
          json_extract(${tmdbDetailsCache.payload}, '$.watch_providers.results.US')
        )`,
      })
      .from(tmdbDetailsCache)
      .where(
        and(
          eq(tmdbDetailsCache.externalSource, "tmdb"),
          inArray(tmdbDetailsCache.externalId, chunk),
        ),
      ),
    1,
  );
  return rows.map((row) => ({
    externalId: row.externalId,
    payload: {
      networks: parseJsonField(row.networksJson),
      watchProviders: row.hasResults
        ? { results: { US: parseJsonField(row.usProvidersJson) } }
        : undefined,
    },
  }));
}

// Home provider rooms come from TMDB discover, whose `with_watch_providers`
// filter carries the same storefront noise as the raw provider data (an
// Apple TV+ show sold as an Amazon channel matches Prime Video's id). Re-check
// membership with the resolver against cached details. Shows with no cached
// provider data are kept — we can't tell either way, and dropping them would
// empty rooms after a cold ingest.
async function filterCatalogItemsToResolvedProvider<
  T extends { externalSource?: string | null; externalId?: string | null },
>(providerKey: string, items: T[]): Promise<T[]> {
  const tmdbIds = items
    .filter((item) => (item.externalSource ?? "tmdb") === "tmdb" && item.externalId)
    .map((item) => String(item.externalId));
  if (tmdbIds.length === 0) return items;
  let detailRows: Awaited<ReturnType<typeof getTmdbProviderRows>>;
  try {
    detailRows = await getTmdbProviderRows(tmdbIds);
  } catch (error) {
    console.warn("[home-catalog] Provider membership check skipped.", {
      providerKey,
      error: error instanceof Error ? error.message : String(error),
    });
    return items;
  }
  const keysByExternalId = new Map<string, string[] | null>();
  for (const row of detailRows) {
    const hasProviderData = Boolean(row.payload.watchProviders);
    keysByExternalId.set(
      row.externalId,
      hasProviderData ? getWatchProviderKeys(row.payload) : null,
    );
  }
  return items.filter((item) => {
    if ((item.externalSource ?? "tmdb") !== "tmdb" || !item.externalId) return true;
    const keys = keysByExternalId.get(String(item.externalId));
    return !keys || keys.includes(providerKey);
  });
}

// Every lists column listToDoc keeps. The smart-list internals it strips —
// above all vibe_vector, ~1536 floats of JSON per smart list — never need to
// leave D1 for a list read.
const {
  vibeVector: _listVibeVector,
  vibeConstraints: _listVibeConstraints,
  vibeExcludedShowIds: _listVibeExcludedShowIds,
  ...listDocColumns
} = getTableColumns(lists);
type ListDocRow = Omit<
  typeof lists.$inferSelect,
  "vibeVector" | "vibeConstraints" | "vibeExcludedShowIds"
>;

function listToDoc(list: ListDocRow | null | undefined) {
  const doc = toDoc(list) as Record<string, unknown> | null;
  if (doc) {
    // Smart-list internals never leave the server: the stored query vector
    // is ~1536 floats per row and the exclusion memory is owner-private.
    // Clients get the query text + freshness for the badge/subtitle.
    delete doc.vibeVector;
    delete doc.vibeConstraints;
    delete doc.vibeExcludedShowIds;
    doc.isSmartList = Boolean(doc.vibeQuery);
  }
  return doc;
}

// Loads a list and applies the shared visibility rules: owners always see
// their lists; everyone else needs the list public AND the owner's profile
// visible to them (not blocked, private accounts require an approved follow).
async function getViewableList(listId: string, viewerId: string | null) {
  const rows = await db.select().from(lists).where(eq(lists.id, listId)).limit(1);
  const list = rows[0];
  if (!list) {
    return null;
  }
  if (viewerId && list.ownerId === viewerId) {
    return list;
  }
  if (!list.isPublic) {
    return null;
  }
  if (!(await getVisibleProfileAudience(viewerId, list.ownerId))) {
    return null;
  }
  return list;
}

// Attaches owner, follower/show counts, and the viewer's follow state to a
// page of lists with three batched queries instead of per-row lookups.
async function enrichListDocs(
  listRows: Array<ListDocRow>,
  viewerId: string | null,
) {
  if (listRows.length === 0) {
    return [];
  }
  const listIds = listRows.map((list) => list.id);
  const ownerIds = Array.from(new Set(listRows.map((list) => list.ownerId)));

  // A user can follow or own more lists than fit in one IN (), so every
  // lookup fans out over the parameter cap.
  const [itemCounts, followerCounts, viewerFollowRows, ownerRows, previewRows] = await Promise.all([
    queryInChunks(listIds, (chunk) =>
      db
        .select({ listId: listItems.listId, total: count() })
        .from(listItems)
        .where(inArray(listItems.listId, chunk))
        .groupBy(listItems.listId),
    ),
    queryInChunks(listIds, (chunk) =>
      db
        .select({ listId: listFollows.listId, total: count() })
        .from(listFollows)
        .where(inArray(listFollows.listId, chunk))
        .groupBy(listFollows.listId),
    ),
    viewerId
      ? queryInChunks(
          listIds,
          (chunk) =>
            db
              .select({ listId: listFollows.listId })
              .from(listFollows)
              .where(and(eq(listFollows.userId, viewerId), inArray(listFollows.listId, chunk))),
          1,
        )
      : Promise.resolve([] as Array<{ listId: string }>),
    getUsersByIdsChunked(ownerIds),
    // Poster art for list preview cards: the first three posters per list
    // in list order, bounded in SQL (a window rank per list) so a page of
    // long lists doesn't pull every item row just to keep three. Chunk
    // order is list-id order per chunk only, but consumers group by list
    // id so that is enough.
    queryInChunks(listIds, (chunk) => {
      const rankedItems = db
        .select({
          listId: listItems.listId,
          posterUrl: shows.posterUrl,
          rowNumber:
            sql<number>`row_number() over (partition by ${listItems.listId} order by ${listItems.position})`.as(
              "row_number",
            ),
        })
        .from(listItems)
        .innerJoin(shows, eq(shows.id, listItems.showId))
        .where(and(inArray(listItems.listId, chunk), sql`${shows.posterUrl} is not null`))
        .as("ranked_items");
      return db
        .select({
          listId: rankedItems.listId,
          posterUrl: rankedItems.posterUrl,
          rowNumber: rankedItems.rowNumber,
        })
        .from(rankedItems)
        .where(sql`${rankedItems.rowNumber} <= 3`)
        .orderBy(rankedItems.listId, sql`${rankedItems.rowNumber}`);
    }),
  ]);

  const itemCountByList = new Map(itemCounts.map((row) => [row.listId, Number(row.total)]));
  const followerCountByList = new Map(
    followerCounts.map((row) => [row.listId, Number(row.total)]),
  );
  const viewerFollowSet = new Set(viewerFollowRows.map((row) => row.listId));
  const ownersById = new Map(ownerRows.map((owner) => [owner.id, toClientUser(owner)]));
  const previewPostersByList = new Map<string, string[]>();
  for (const row of previewRows) {
    if (!row.posterUrl) continue;
    const posters = previewPostersByList.get(row.listId) ?? [];
    if (posters.length >= 3) continue;
    posters.push(row.posterUrl);
    previewPostersByList.set(row.listId, posters);
  }

  return listRows.map((list) => {
    const owner = ownersById.get(list.ownerId) ?? null;
    return {
      ...listToDoc(list),
      owner,
      ownerName: owner?.displayName ?? owner?.name ?? owner?.username ?? null,
      itemCount: itemCountByList.get(list.id) ?? 0,
      followerCount: followerCountByList.get(list.id) ?? 0,
      viewerIsFollowing: viewerFollowSet.has(list.id),
      isOwner: viewerId != null && list.ownerId === viewerId,
      previewPosters: previewPostersByList.get(list.id) ?? [],
    };
  });
}

function catalogFromTmdb(result: any) {
  return {
    externalSource: "tmdb",
    externalId: String(result.id),
    title: result.name ?? result.original_name ?? "Untitled",
    year:
      typeof result.first_air_date === "string" && result.first_air_date.length >= 4
        ? Number(result.first_air_date.slice(0, 4))
        : undefined,
    posterUrl: result.poster_path ? `https://image.tmdb.org/t/p/w500${result.poster_path}` : undefined,
    backdropUrl: result.backdrop_path
      ? `https://image.tmdb.org/t/p/w1280${result.backdrop_path}`
      : undefined,
    overview: result.overview ?? undefined,
    genreIds: Array.isArray(result.genre_ids) ? result.genre_ids : undefined,
    originalLanguage: result.original_language ?? undefined,
    originCountries: Array.isArray(result.origin_country) ? result.origin_country : undefined,
    tmdbPopularity: typeof result.popularity === "number" ? result.popularity : undefined,
    tmdbVoteAverage: typeof result.vote_average === "number" ? result.vote_average : undefined,
    tmdbVoteCount: typeof result.vote_count === "number" ? result.vote_count : undefined,
  };
}

function tmdbImageUrl(path: unknown, size = "original") {
  if (typeof path !== "string" || path.length === 0) {
    return null;
  }
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

function normalizeTmdbSeasonSummary(season: any) {
  return {
    ...season,
    airDate: season.airDate ?? season.air_date ?? null,
    episodeCount: season.episodeCount ?? season.episode_count ?? 0,
    posterPath: season.posterPath ?? tmdbImageUrl(season.poster_path, "w342"),
    seasonNumber: season.seasonNumber ?? season.season_number,
  };
}

function normalizeTmdbEpisode(episode: any) {
  return {
    ...episode,
    airDate: episode.airDate ?? episode.air_date ?? null,
    episodeNumber: episode.episodeNumber ?? episode.episode_number,
    seasonNumber: episode.seasonNumber ?? episode.season_number,
    stillPath: episode.stillPath ?? tmdbImageUrl(episode.still_path, "w780"),
    voteAverage: episode.voteAverage ?? episode.vote_average ?? 0,
    voteCount: episode.voteCount ?? episode.vote_count ?? 0,
  };
}

const SHOW_CAST_LIMIT = 20;
const SHOW_CREW_LIMIT = 12;
// Header-worthy crew: the roles readers actually recognize on a show page.
const NOTABLE_CREW_JOBS = new Set([
  "Creator",
  "Director",
  "Writer",
  "Executive Producer",
  "Showrunner",
  "Composer",
  "Original Music Composer",
]);

// Top-billed cast for the show page rail, with click-through person ids and
// ready-to-render headshot URLs. Idempotent: cached payloads that were
// normalized before storage pass through unchanged.
export function normalizeTmdbCast(payload: any) {
  const raw = Array.isArray(payload?.cast)
    ? payload.cast
    : Array.isArray(payload?.credits?.cast)
      ? payload.credits.cast
      : [];
  return raw
    .filter((member: any) => member && member.id != null && member.name)
    .slice(0, SHOW_CAST_LIMIT)
    .map((member: any) => ({
      id: member.id,
      name: member.name,
      character: member.character ?? "",
      profilePath: member.profilePath ?? tmdbImageUrl(member.profile_path, "w185"),
    }));
}

// Notable crew deduped by person, with their jobs merged ("Director, Writer").
export function normalizeTmdbCrew(payload: any) {
  const raw = Array.isArray(payload?.crew)
    ? payload.crew
    : Array.isArray(payload?.credits?.crew)
      ? payload.credits.crew
      : [];
  const byPerson = new Map<number, any>();
  for (const member of raw) {
    if (!member || member.id == null || !member.name) continue;
    const alreadyNormalized = typeof member.job === "string" && member.profilePath !== undefined;
    if (!alreadyNormalized && !NOTABLE_CREW_JOBS.has(member.job)) continue;
    const existing = byPerson.get(member.id);
    if (existing) {
      if (member.job && !existing.job.includes(member.job)) {
        existing.job = `${existing.job}, ${member.job}`;
      }
      continue;
    }
    byPerson.set(member.id, {
      id: member.id,
      name: member.name,
      job: member.job ?? "",
      profilePath: member.profilePath ?? tmdbImageUrl(member.profile_path, "w185"),
    });
  }
  return Array.from(byPerson.values()).slice(0, SHOW_CREW_LIMIT);
}

export function normalizeTmdbShowDetails(payload: any) {
  if (!payload) {
    return payload;
  }
  const seasons = Array.isArray(payload.seasons)
    ? payload.seasons.map(normalizeTmdbSeasonSummary)
    : [];
  const regularSeasons = seasons.filter((season: any) => season.seasonNumber > 0);

  return {
    ...payload,
    backdropPath: tmdbImageUrl(payload.backdrop_path, "w1280") ?? payload.backdropPath,
    cast: normalizeTmdbCast(payload),
    crew: normalizeTmdbCrew(payload),
    episodeRunTime:
      payload.episodeRunTime ??
      (Array.isArray(payload.episode_run_time) ? payload.episode_run_time[0] : undefined),
    numberOfEpisodes:
      payload.numberOfEpisodes ??
      payload.number_of_episodes ??
      regularSeasons.reduce(
        (total: number, season: any) => total + (season.episodeCount ?? season.episode_count ?? 0),
        0,
      ),
    numberOfSeasons:
      payload.numberOfSeasons ??
      payload.number_of_seasons ??
      regularSeasons.length,
    posterPath: payload.posterPath ?? tmdbImageUrl(payload.poster_path, "w500"),
    seasons,
  };
}

function normalizeTmdbSeasonDetails(payload: any) {
  if (!payload) {
    return payload;
  }

  return {
    ...payload,
    airDate: payload.airDate ?? payload.air_date ?? null,
    posterPath: payload.posterPath ?? tmdbImageUrl(payload.poster_path, "w342"),
    seasonNumber: payload.seasonNumber ?? payload.season_number,
    episodes: Array.isArray(payload.episodes)
      ? payload.episodes.map(normalizeTmdbEpisode)
      : [],
  };
}

// Shape a v2 season-cache payload like normalizeTmdbSeasonDetails output so
// the episode guide/sheet can't tell a cache hit from a live TMDB fetch.
function seasonDetailsFromCachedPayload(payload: CachedSeasonPayload) {
  return {
    seasonNumber: payload.seasonNumber,
    airDate: payload.airDate ?? null,
    posterPath: payload.posterPath ?? null,
    episodes: payload.episodes.map((episode) => ({
      airDate: episode.airDate ?? null,
      air_date: episode.airDate ?? null,
      episodeNumber: episode.episodeNumber,
      episode_number: episode.episodeNumber,
      seasonNumber: episode.seasonNumber,
      season_number: episode.seasonNumber,
      name: episode.name ?? null,
      overview: episode.overview ?? null,
      runtime: episode.runtime ?? null,
      stillPath: episode.stillUrl ?? null,
      voteAverage: episode.voteAverage ?? 0,
      voteCount: episode.voteCount ?? 0,
      guestStars: episode.guestStars ?? [],
      crew: episode.crew ?? [],
    })),
  };
}

// The show page reads a fixed set of fields from extendedDetails; the rest of
// the raw TMDB payload (duplicated credits arrays, recommendations, the
// all-countries providers object) was ~85% of the bytes. Project on the way
// out; the full blob stays in tmdb_details_cache for server-side consumers.
// This also fixes two silently-dead sections: the client expects camelCase
// `watchProviders` and an array `videos`, neither of which the raw payload
// shape ever satisfied.
function projectExtendedDetailsForClient(details: any) {
  if (!details) {
    return null;
  }
  const rawVideos = Array.isArray(details.videos)
    ? details.videos
    : Array.isArray(details.videos?.results)
      ? details.videos.results
      : [];
  const rawSimilar = Array.isArray(details.similar)
    ? details.similar
    : Array.isArray(details.similar?.results)
      ? details.similar.results
      : [];
  return {
    backdropPath: details.backdropPath ?? null,
    posterPath: details.posterPath ?? tmdbImageUrl(details.poster_path, "w500") ?? null,
    cast: Array.isArray(details.cast) ? details.cast : [],
    crew: Array.isArray(details.crew) ? details.crew : [],
    contentRating: details.contentRating ?? details.content_rating ?? null,
    createdBy: details.createdBy ?? details.created_by ?? [],
    episodeRunTime:
      details.episodeRunTime ??
      (Array.isArray(details.episode_run_time) ? details.episode_run_time[0] : null) ??
      null,
    firstAirDate: details.firstAirDate ?? details.first_air_date ?? null,
    genres: Array.isArray(details.genres) ? details.genres : [],
    lastAirDate: details.lastAirDate ?? details.last_air_date ?? null,
    networks: Array.isArray(details.networks)
      ? details.networks.map((network: any) => ({ id: network?.id, name: network?.name }))
      : [],
    numberOfEpisodes: details.numberOfEpisodes ?? null,
    numberOfSeasons: details.numberOfSeasons ?? null,
    seasons: Array.isArray(details.seasons) ? details.seasons : [],
    similar: {
      results: rawSimilar.slice(0, 12).map((entry: any) => ({
        id: entry?.id,
        name: entry?.name ?? entry?.title ?? null,
        poster_path: entry?.poster_path ?? null,
        first_air_date: entry?.first_air_date ?? null,
        vote_average: entry?.vote_average ?? null,
      })),
    },
    status: details.status ?? null,
    tagline: details.tagline ?? null,
    videos: rawVideos
      .filter(
        (video: any) =>
          video?.key &&
          video?.site === "YouTube" &&
          (video?.type === "Trailer" || video?.type === "Teaser"),
      )
      .slice(0, 8)
      .map((video: any) => ({
        key: video.key,
        name: video.name ?? null,
        type: video.type ?? null,
      })),
    voteAverage: details.vote_average ?? details.voteAverage ?? null,
    voteCount: details.vote_count ?? details.voteCount ?? null,
    // Resolved through lib/watchProviders at read time, so cached payloads
    // get the current rules without a re-ingest. Ordered original-first.
    watchProviders: resolveWatchProviders(details, { region: "US" }).map((provider) => ({
      id: provider.key,
      key: provider.key,
      name: provider.name,
      logoUrl: provider.logoUrl,
      source: provider.source,
      deepLinkUrl: null,
    })),
  };
}

// List surfaces only need the artwork fallback from the details cache, not
// the whole cached payload (~80KB/show once serialized as `extendedDetails`).
// One json_extract query covers every show; only /show/[id] reads the full
// payload via showDocWithCachedArtwork below.
async function attachCachedArtworkToShowRows(rows: (typeof shows.$inferSelect | null | undefined)[]) {
  const docs = rows.map((row) => ({ row, doc: showToDoc(row) }));
  const tmdbIds = Array.from(
    new Set(
      docs
        .filter(({ row }) =>
          row?.externalSource === "tmdb" &&
          (row.posterUrl == null || row.backdropUrl == null || row.backdropUrl.includes("/original/")),
        )
        .map(({ row }) => row!.externalId),
    ),
  );
  const artworkByExternalId = new Map<string, { backdropUrl: string | null; posterUrl: string | null }>();
  if (tmdbIds.length) {
    const cachedRows = (
      await Promise.all(
        chunkForSqlParams(tmdbIds, 1).map((chunk) =>
          db
            .select({
              externalId: tmdbDetailsCache.externalId,
              backdropPath: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.backdropPath')`,
              rawBackdropPath: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.backdrop_path')`,
              posterPath: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.posterPath')`,
              rawPosterPath: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.poster_path')`,
            })
            .from(tmdbDetailsCache)
            .where(
              and(
                eq(tmdbDetailsCache.externalSource, "tmdb"),
                inArray(tmdbDetailsCache.externalId, chunk),
              ),
            ),
        ),
      )
    ).flat();
    for (const cached of cachedRows) {
      artworkByExternalId.set(cached.externalId, {
        backdropUrl: cached.backdropPath ?? tmdbImageUrl(cached.rawBackdropPath, "w1280") ?? null,
        posterUrl: cached.posterPath ?? tmdbImageUrl(cached.rawPosterPath, "w500") ?? null,
      });
    }
  }

  return docs.map(({ row, doc }) => {
    if (!doc || row?.externalSource !== "tmdb") {
      return doc;
    }
    const artwork = artworkByExternalId.get(row.externalId);
    const hasUsableStoredBackdrop =
      typeof doc.backdropUrl === "string" && !doc.backdropUrl.includes("/original/");
    const storedBackdropUrl =
      typeof doc.backdropUrl === "string" && doc.backdropUrl.includes("/original/")
        ? null
        : doc.backdropUrl;
    return {
      ...doc,
      backdropUrl: hasUsableStoredBackdrop
        ? doc.backdropUrl
        : storedBackdropUrl ?? artwork?.backdropUrl ?? null,
      posterUrl: doc.posterUrl ?? artwork?.posterUrl ?? null,
    };
  });
}

// The show and cached details are always read together. The source
// predicate also keeps a person with the same external id out of this join.
async function readShowWithDetails(showId: string) {
  const [row] = await db
    .select({
      show: shows,
      cached: {
        id: tmdbDetailsCache.id,
        expiresAt: tmdbDetailsCache.expiresAt,
        payload: tmdbDetailsCache.payload,
      },
    })
    .from(shows)
    .leftJoin(tmdbDetailsCache, and(
      eq(shows.externalSource, "tmdb"),
      eq(tmdbDetailsCache.externalSource, shows.externalSource),
      eq(tmdbDetailsCache.externalId, shows.externalId),
    ))
    .where(eq(shows.id, showId))
    .limit(1);
  return row;
}

async function showDocWithCachedArtwork(showId: string) {
  const row = await readShowWithDetails(showId);
  const doc = showToDoc(row?.show);
  if (!doc || row.show.externalSource !== "tmdb") return doc;
  const details = normalizeTmdbShowDetails(row.cached?.payload);
  const hasUsableStoredBackdrop =
    typeof doc?.backdropUrl === "string" && !doc.backdropUrl.includes("/original/");
  const cachedBackdropUrl = details?.backdropPath ?? null;
  const storedBackdropUrl =
    typeof doc.backdropUrl === "string" && doc.backdropUrl.includes("/original/")
      ? null
      : doc.backdropUrl;
  return {
    ...doc,
    backdropUrl: hasUsableStoredBackdrop ? doc.backdropUrl : storedBackdropUrl ?? cachedBackdropUrl,
    posterUrl: doc.posterUrl ?? details?.posterPath ?? null,
    extendedDetails: projectExtendedDetailsForClient(details),
  };
}

async function tmdb(path: string, params: Record<string, string | number | undefined> = {}) {
  const apiKey = process.env.TMDB_API_KEY;
  if (!apiKey) {
    throw new ApiError(500, "tmdb_unconfigured", "TMDB_API_KEY is not configured");
  }
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  url.searchParams.set("api_key", apiKey);
  url.searchParams.set("language", "en-US");
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new ApiError(response.status, "tmdb_error", `TMDB request failed with ${response.status}`);
  }
  return await response.json();
}

function readImdbIdFromDetailsPayload(payload: unknown): string | null {
  const raw = payload as { external_ids?: { imdb_id?: unknown } } | null;
  const imdbId = raw?.external_ids?.imdb_id;
  return typeof imdbId === "string" && imdbId.startsWith("tt") ? imdbId : null;
}

// Fetch full TMDB details for a show and refresh the details cache (plus the
// imdb-id/artwork side channels that ride along with a fresh payload).
async function fetchAndCacheShowDetails(
  show: typeof shows.$inferSelect,
  // Only the id is needed: an existing row is refreshed in place, so callers
  // holding just the slim projection can pass `{ id }`.
  cachedRow?: Pick<typeof tmdbDetailsCache.$inferSelect, "id">,
) {
  const payload = normalizeTmdbShowDetails(
    await tmdb(`/tv/${show.externalId}`, { append_to_response: "credits,videos,watch/providers,similar,recommendations,external_ids" }),
  );
  const now = Date.now();
  // Active shows churn (new episodes, next-episode pointers) so they expire
  // fast; ended shows barely change and can ride the cache for a week.
  const isActiveShow =
    payload?.in_production === true ||
    payload?.next_episode_to_air != null ||
    payload?.status === "Returning Series" ||
    payload?.status === "In Production";
  const expiresAt = now + (isActiveShow ? 12 : 7 * 24) * 60 * 60 * 1000;
  const fetchedImdbId = readImdbIdFromDetailsPayload(payload);
  const storedBackdropUrl =
    typeof show.backdropUrl === "string" && show.backdropUrl.includes("/original/")
      ? null
      : show.backdropUrl;
  const showPatch: Partial<typeof shows.$inferInsert> = {};
  if (show.imdbId == null && fetchedImdbId) {
    showPatch.imdbId = fetchedImdbId;
  }
  if ((!storedBackdropUrl && payload?.backdropPath) || (!show.posterUrl && payload?.posterPath)) {
    showPatch.backdropUrl = storedBackdropUrl ?? payload.backdropPath ?? null;
    showPatch.posterUrl = show.posterUrl ?? payload.posterPath ?? null;
  }
  // The imdb-id/artwork backfills and the cache upsert are side channels of
  // the fetch — the caller already has the payload, so they ride the
  // background scope in one batch. The upsert keys on the unique
  // (source, id) index so two concurrent refreshes can't double-insert.
  const writes = [
    ...(Object.keys(showPatch).length > 0
      ? [db.update(shows).set({ ...showPatch, updatedAt: now }).where(eq(shows.id, show.id))]
      : []),
    db
      .insert(tmdbDetailsCache)
      .values({
        id: cachedRow?.id ?? createId("tmdbdetails"),
        externalSource: show.externalSource,
        externalId: show.externalId,
        payload,
        fetchedAt: now,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [tmdbDetailsCache.externalSource, tmdbDetailsCache.externalId],
        set: { payload, fetchedAt: now, expiresAt },
      }),
  ];
  deferBackgroundWork(
    db.batch(writes as [(typeof writes)[number], ...(typeof writes)[number][]]),
    `show details cache ${show.externalId}`,
  );
  return payload;
}

// TMDB person payloads ride the same details-cache table under their own
// source key so they never collide with show rows.
const PERSON_CACHE_SOURCE = "tmdb-person";
const PERSON_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function fetchPersonPayload(personId: number) {
  const externalId = String(personId);
  const cached = await db
    .select()
    .from(tmdbDetailsCache)
    .where(
      and(
        eq(tmdbDetailsCache.externalSource, PERSON_CACHE_SOURCE),
        eq(tmdbDetailsCache.externalId, externalId),
      ),
    )
    .limit(1);
  const cachedRow = cached[0];
  if (cachedRow && cachedRow.expiresAt > Date.now()) {
    return cachedRow.payload;
  }
  if (cachedRow) {
    // Stale-while-revalidate: a week-old filmography is served now and
    // refreshed off the response path; only a never-seen person blocks.
    deferBackgroundWork(
      refreshPersonPayload(personId, externalId),
      `person cache refresh ${externalId}`,
    );
    return cachedRow.payload;
  }
  return await refreshPersonPayload(personId, externalId);
}

async function refreshPersonPayload(personId: number, externalId: string) {
  const payload = await tmdb(`/person/${personId}`, { append_to_response: "tv_credits" });
  const now = Date.now();
  const expiresAt = now + PERSON_CACHE_TTL_MS;
  deferBackgroundWork(
    db
      .insert(tmdbDetailsCache)
      .values({
        id: createId("tmdbdetails"),
        externalSource: PERSON_CACHE_SOURCE,
        externalId,
        payload,
        fetchedAt: now,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [tmdbDetailsCache.externalSource, tmdbDetailsCache.externalId],
        set: { payload, fetchedAt: now, expiresAt },
      }),
    `person cache upsert ${externalId}`,
  );
  return payload;
}

type PersonCreditAccumulator = {
  externalId: string;
  title: string;
  posterPath: string | null;
  firstAirDate: string | null;
  voteAverage: number | null;
  popularity: number;
  episodeCount: number;
  roles: string[];
};

// Collapse TMDB tv credits (one row per role) into one entry per show, then
// resolve each against the local catalog so the client can navigate directly.
export function mergeTvCredits(rawCredits: unknown): PersonCreditAccumulator[] {
  const credits = Array.isArray(rawCredits) ? rawCredits : [];
  const byShow = new Map<string, PersonCreditAccumulator>();
  for (const credit of credits) {
    if (!credit || credit.id == null) continue;
    const externalId = String(credit.id);
    const role =
      typeof credit.character === "string" && credit.character.length > 0
        ? credit.character
        : typeof credit.job === "string" && credit.job.length > 0
          ? credit.job
          : null;
    const existing = byShow.get(externalId);
    if (existing) {
      existing.episodeCount += credit.episode_count ?? 0;
      if (role && !existing.roles.includes(role)) {
        existing.roles.push(role);
      }
      continue;
    }
    byShow.set(externalId, {
      externalId,
      title: credit.name ?? credit.original_name ?? "Untitled",
      posterPath: tmdbImageUrl(credit.poster_path, "w342"),
      firstAirDate: credit.first_air_date ?? null,
      voteAverage: typeof credit.vote_average === "number" ? credit.vote_average : null,
      popularity: typeof credit.popularity === "number" ? credit.popularity : 0,
      episodeCount: credit.episode_count ?? 0,
      roles: role ? [role] : [],
    });
  }
  // Long-running roles first; popularity breaks ties among guest spots.
  return Array.from(byShow.values()).sort(
    (a, b) => b.episodeCount - a.episodeCount || b.popularity - a.popularity,
  );
}

async function resolvePersonCredits(merged: PersonCreditAccumulator[]) {
  const externalIds = merged.map((credit) => credit.externalId);
  const localRows: (typeof shows.$inferSelect)[] = [];
  for (const chunk of chunkForSqlParams(externalIds, 1)) {
    if (chunk.length === 0) continue;
    localRows.push(
      ...(await db
        .select()
        .from(shows)
        .where(and(eq(shows.externalSource, "tmdb"), inArray(shows.externalId, chunk)))),
    );
  }
  const localByExternalId = new Map(localRows.map((row) => [row.externalId, row]));
  return merged.map((credit) => {
    const local = localByExternalId.get(credit.externalId);
    return {
      showId: local?.id ?? null,
      externalId: credit.externalId,
      title: local?.title ?? credit.title,
      posterUrl: local?.posterUrl ?? credit.posterPath,
      year:
        local?.year ??
        (typeof credit.firstAirDate === "string" && credit.firstAirDate.length >= 4
          ? Number(credit.firstAirDate.slice(0, 4))
          : null),
      voteAverage: local?.tmdbVoteAverage ?? credit.voteAverage,
      episodeCount: credit.episodeCount,
      roles: credit.roles,
    };
  });
}

// Resolve a show's IMDb id from the context the caller already holds (the
// slim projection carries the cached payload's external_ids), persisting it
// on the shows row in the background. An empty string records "TMDB has no
// mapping" so unrated shows don't refetch every call; transient TMDB failures
// leave the column null so a later call retries. The write only ever fills a
// null column — a concurrent fill of the same value never re-writes it.
async function ensureShowImdbId(context: ShowMetadataContext): Promise<string | null> {
  const show = context.show;
  if (!show) {
    return null;
  }
  if (typeof show.imdbId === "string") {
    return show.imdbId.startsWith("tt") ? show.imdbId : null;
  }
  if (show.externalSource !== "tmdb") {
    return null;
  }
  let imdbId = context.detailImdbId;
  if (!imdbId) {
    try {
      const payload = (await tmdb(`/tv/${show.externalId}/external_ids`)) as {
        imdb_id?: unknown;
      };
      imdbId =
        typeof payload?.imdb_id === "string" && payload.imdb_id.startsWith("tt")
          ? payload.imdb_id
          : null;
    } catch {
      return null;
    }
  }
  deferBackgroundWork(
    db
      .update(shows)
      .set({ imdbId: imdbId ?? "", updatedAt: Date.now() })
      .where(and(eq(shows.id, show.id), isNull(shows.imdbId))),
    "show imdb id write-back",
  );
  return imdbId;
}

// TMDB discover ids per home provider room, from the same registry the
// resolver uses (direct + tier + storefront-channel ids), so a show sold only
// as "<service> Amazon Channel" still lands in its service's room. Membership
// is then re-checked against resolved providers in loadHomeCatalogList.
const providerIds: Record<string, number | string> = Object.fromEntries(
  [
    "netflix",
    "apple_tv",
    "max",
    "disney_plus",
    "hulu",
    "peacock",
    "prime_video",
    "paramount_plus",
    "mgm_plus",
  ].map((key) => [key, getWatchServiceTmdbProviderIds(key).join("|")]),
);

const genreCategoryIds: Record<string, number> = {
  genre_animation: 16,
  genre_comedy: 35,
  genre_crime: 80,
  genre_drama: 18,
  genre_sci_fi: 10765,
};

const noisyTvGenreIds = "10763,10764,10767";
const editorialSeedGroupsByTmdbCategory: Record<string, HomeEditorialSeedGroup | undefined> = {
  fresh_premieres: "newOrBack",
  breakout_premieres: "newOrBack",
  critics_choice: "quality",
  quick_picks: "quick",
};

function catalogItemFromShowRow(show: typeof shows.$inferSelect) {
  return {
    showId: show.id,
    externalSource: show.externalSource,
    externalId: show.externalId,
    title: show.title,
    year: show.year ?? undefined,
    posterUrl: show.posterUrl ?? undefined,
    backdropUrl: show.backdropUrl ?? undefined,
    overview: show.overview ?? undefined,
    genreIds: show.genreIds ?? undefined,
    originalLanguage: show.originalLanguage ?? undefined,
    originCountries: show.originCountries ?? undefined,
    tmdbPopularity: show.tmdbPopularity ?? undefined,
    tmdbVoteAverage: show.tmdbVoteAverage ?? undefined,
    tmdbVoteCount: show.tmdbVoteCount ?? undefined,
  };
}

function buildFtsMatchQuery(text: string): string | null {
  const tokens = normalizeSearchText(text).split(/\s+/).filter(Boolean).slice(0, 8);
  if (tokens.length === 0) {
    return null;
  }
  // Quote every token so user input can't hit FTS5 query syntax; the final
  // token prefix-matches so results appear while the user is still typing.
  return tokens
    .map((token, index) => (index === tokens.length - 1 ? `"${token}"*` : `"${token}"`))
    .join(" ");
}

// Full-text search over the bulk-ingested catalog: bm25 relevance blended
// with TMDB popularity so "the office" surfaces the show everyone means.
async function searchShowsLocal(text: string, limit: number) {
  const match = buildFtsMatchQuery(text);
  if (!match) {
    return [];
  }
  // Sort only rowids and scores. Hydrate the winners in the same SQL
  // statement so the catalog never makes a second trip or reorders ties.
  return db
    .select(getTableColumns(shows))
    .from(shows)
    .innerJoin(sql`(
      SELECT f.rowid AS row_id,
        bm25(shows_fts, 8.0, 4.0, 2.0) - 1.6 * ln(1.0 + coalesce(s.tmdb_popularity, 0.0)) AS score
      FROM shows_fts f
      JOIN shows s ON s.rowid = f.rowid
      WHERE shows_fts MATCH ${match}
      ORDER BY score, f.rowid
      LIMIT ${limit}
    ) AS ranked`, sql`"shows".rowid = ranked.row_id`)
    .orderBy(sql`ranked.score, ranked.row_id`);
}

async function searchCatalog(text: string, limit: number) {
  const normalized = text.trim();
  if (!normalized) {
    return [];
  }

  // Local-first: the bulk ingest keeps (nearly) the whole TMDB TV catalog in
  // D1, so live TMDB search is only a fallback for thin local results.
  const localRows = await searchShowsLocal(normalized, limit + 3).catch(() => []);
  const local = preferEstablishedShows(localRows).slice(0, limit).map(catalogItemFromShowRow);
  if (localRows.length >= Math.min(limit, 8)) {
    return local;
  }
  try {
    const remote = await searchCatalogRemote(normalized, limit);
    const seen = new Set(local.map((item) => item.externalId));
    return preferEstablishedShows([
      ...local, ...remote.filter((item: any) => !seen.has(String(item.externalId))),
    ]).slice(0, limit);
  } catch {
    return local;
  }
}

async function searchCatalogRemote(text: string, limit: number) {
  const normalized = text.trim();
  if (!normalized) {
    return [];
  }

  const cacheKey = normalized.toLowerCase();
  const cached = await db.select().from(tmdbSearchCache).where(eq(tmdbSearchCache.query, cacheKey)).limit(1);
  if (cached[0] && cached[0].expiresAt > Date.now()) {
    return (cached[0].results as any[]).slice(0, limit);
  }

  const payload = await tmdb("/search/tv", { query: normalized, page: 1 });
  const results = (payload.results ?? []).map(catalogFromTmdb).slice(0, limit);
  const now = Date.now();
  const expiresAt = now + 24 * 60 * 60 * 1000;
  if (cached[0]) {
    await db.update(tmdbSearchCache).set({ results, fetchedAt: now, expiresAt }).where(eq(tmdbSearchCache.id, cached[0].id));
  } else {
    await db.insert(tmdbSearchCache).values({ id: createId("tmdbsearch"), query: cacheKey, results, fetchedAt: now, expiresAt });
  }
  return results;
}

type HomeCatalogStaleFallbackHandler = (args: {
  category: string;
  limit: number;
  page: number;
}) => void;

type TmdbListRequest = {
  path: string;
  params: Record<string, string | number | undefined>;
};

type TmdbListOptions = {
  /** Cron path: always refetch (no stale-while-revalidate short-circuit). */
  forceRefresh?: boolean;
  // null is a known miss, undefined means the caller hasn't looked yet.
  cachedRow?: typeof tmdbListCache.$inferSelect | null;
};

function tmdbListKey(category: string, limit: number, page = 1) {
  // Only first provider pages need the new premiere candidate pool.
  const version = page === 1 && providerIds[category] ? "v7" : "v6";
  return `${version}:${category}:${page}:${limit}`;
}

// Cached TMDB list for a home category. A fresh row is served as-is; an
// expired row inside the stale grace is served immediately while the
// refetch rides the background scope (a user request no longer pays for
// up to 16 TMDB round trips when the home surface expires at once). Only a
// missing row — or one past the grace — blocks on TMDB.
async function getTmdbList(
  category: string,
  limit: number,
  page: number,
  onStaleFallback?: HomeCatalogStaleFallbackHandler,
  options: TmdbListOptions = {},
) {
  const cacheKey = tmdbListKey(category, limit, page);
  const cachedRow = options.cachedRow === undefined
    ? (await db.select().from(tmdbListCache).where(eq(tmdbListCache.category, cacheKey)).limit(1))[0]
    : options.cachedRow ?? undefined;
  // Legacy empty rows used to hide provider inventory for six hours.
  const hasItems = cachedRow && Array.isArray(cachedRow.results) && cachedRow.results.length > 0;
  if (cachedRow && !options.forceRefresh && (hasItems || cachedRow.expiresAt - cachedRow.fetchedAt <= 60000)) {
    if (isHomeCatalogCacheFresh(cachedRow.expiresAt)) {
      return cachedRow.results as any[];
    }
    if (hasItems && isHomeCatalogCacheUsableAfterError(cachedRow.expiresAt)) {
      onStaleFallback?.({ category, limit, page });
      deferBackgroundWork(
        refreshTmdbListCache(category, limit, page, cacheKey, cachedRow, { deferSideWrites: true }),
        `home catalog refresh ${cacheKey}`,
      );
      return cachedRow.results as any[];
    }
  }

  try {
    return await refreshTmdbListCache(category, limit, page, cacheKey, cachedRow, {
      // The cron has no request scope to hand deferred work to, so it
      // waits for the catalog upsert itself.
      deferSideWrites: !options.forceRefresh,
    });
  } catch (error) {
    // Retain outage protection across a cache version change. This read
    // is only needed if the first fetch after deployment fails.
    const fallback = !hasItems && cacheKey.startsWith("v7:")
      ? (await db.select().from(tmdbListCache)
          .where(eq(tmdbListCache.category, cacheKey.replace(/^v7:/, "v6:"))).limit(1))[0]
      : cachedRow;
    if (fallback && Array.isArray(fallback.results) && fallback.results.length &&
        isHomeCatalogCacheUsableAfterError(fallback.expiresAt)) {
      console.warn("[home-catalog] Serving stale TMDB list cache after refresh failure.", {
        category,
        limit,
        page,
        error: error instanceof Error ? error.message : String(error),
      });
      onStaleFallback?.({ category, limit, page });
      return fallback.results;
    }
    throw error;
  }
}

// Fetch + rank + persist one category list. Throws on TMDB failure; the
// caller decides whether a stale row can stand in.
async function refreshTmdbListCache(
  category: string,
  limit: number,
  page: number,
  cacheKey: string,
  cachedRow: typeof tmdbListCache.$inferSelect | undefined,
  options: { deferSideWrites: boolean },
) {
  let request: TmdbListRequest;
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  const twoWeeksDate = new Date(today);
  twoWeeksDate.setDate(today.getDate() - 14);
  const twoWeeksIso = twoWeeksDate.toISOString().slice(0, 10);
  const recentDate = new Date(today);
  recentDate.setDate(today.getDate() - 90);
  const recentIso = recentDate.toISOString().slice(0, 10);
  const oneYearDate = new Date(today);
  oneYearDate.setDate(today.getDate() - 365);
  const oneYearIso = oneYearDate.toISOString().slice(0, 10);
  const fiveYearStartIso = `${today.getUTCFullYear() - 5}-01-01`;
  const recentYearStartIso = `${today.getUTCFullYear() - 2}-01-01`;

  if (category === "trending_day") {
    request = { path: "/trending/tv/day", params: {} };
  } else if (category === "trending_week") {
    request = { path: "/trending/tv/week", params: {} };
  } else if (category === "rising_now") {
    request = {
      path: "/discover/tv",
      params: {
        "air_date.gte": twoWeeksIso,
        "air_date.lte": todayIso,
        "vote_count.gte": 25,
        "vote_average.gte": 7,
        sort_by: "popularity.desc",
        timezone: "America/Los_Angeles",
        without_genres: noisyTvGenreIds,
      },
    };
  } else if (category === "airing_today") {
    request = { path: "/tv/airing_today", params: {} };
  } else if (category === "on_the_air") {
    request = { path: "/tv/on_the_air", params: {} };
  } else if (category === "fresh_premieres" || category === "breakout_premieres") {
    request = {
      path: "/discover/tv",
      params: {
        "first_air_date.gte": recentIso,
        "first_air_date.lte": todayIso,
        "vote_count.gte": category === "breakout_premieres" ? 25 : 15,
        "vote_average.gte": category === "breakout_premieres" ? 7 : undefined,
        sort_by: "popularity.desc",
        without_genres: noisyTvGenreIds,
      },
    };
  } else if (category === "top_rated" || category === "critics_choice") {
    request = {
      path: "/discover/tv",
      params: {
        "first_air_date.gte": category === "critics_choice" ? recentYearStartIso : undefined,
        "vote_count.gte": category === "critics_choice" ? 100 : 350,
        "vote_average.gte": category === "critics_choice" ? 7.6 : 7.5,
        sort_by: category === "critics_choice" ? "popularity.desc" : "vote_average.desc",
        without_genres: noisyTvGenreIds,
      },
    };
  } else if (category === "quick_picks") {
    request = {
      path: "/discover/tv",
      params: {
        "first_air_date.gte": fiveYearStartIso,
        "vote_count.gte": 50,
        "vote_average.gte": 7.1,
        sort_by: "popularity.desc",
        "with_runtime.lte": 42,
        without_genres: noisyTvGenreIds,
      },
    };
  } else if (category === "hidden_gems") {
    request = {
      path: "/discover/tv",
      params: {
        "vote_count.gte": 40,
        "vote_count.lte": 800,
        "vote_average.gte": 7.4,
        sort_by: "vote_average.desc",
        without_genres: noisyTvGenreIds,
      },
    };
  } else if (genreCategoryIds[category]) {
    request = {
      path: "/discover/tv",
      params: {
        with_genres: genreCategoryIds[category],
        "vote_count.gte": 40,
        sort_by: "popularity.desc",
        without_genres: noisyTvGenreIds,
      },
    };
  } else if (providerIds[category]) {
    request = {
      path: "/discover/tv",
      params: {
        watch_region: "US",
        with_watch_providers: providerIds[category],
        with_watch_monetization_types: "flatrate",
        "air_date.gte": oneYearIso,
        "vote_count.gte": 20,
        sort_by: "popularity.desc",
        without_genres: noisyTvGenreIds,
      },
    };
  } else {
    request = { path: "/trending/tv/week", params: {} };
  }
  // Lists deeper than one TMDB page fetch the following pages in the same
  // refresh; a failed later page degrades to what the earlier pages held.
  const pageNumbers = getTmdbListPageNumbers(page, limit).filter((value) => value <= 500);
  const pagePayloads = await Promise.all(
    pageNumbers.map((pageNumber, index) => {
      const pageRequest = tmdb(request.path, { ...request.params, page: pageNumber });
      return index === 0 ? pageRequest : pageRequest.catch(() => ({ results: [] }));
    }),
  );
  const tmdbResults = pagePayloads.flatMap((payload: any) => payload?.results ?? []);
  // On thin pages widen only the air-date window. Never swap in trending
  // titles or rewind pagination. Recheck membership for the combined pool.
  if (providerIds[category] && tmdbResults.length < Math.min(limit, 12)) {
    const wider = await tmdb(request.path, {
      ...request.params, "air_date.gte": undefined, page,
    }).catch(() => null);
    const ids = new Set(tmdbResults.map((item: any) => item.id));
    for (const item of wider?.results ?? []) {
      if (!ids.has(item.id)) tmdbResults.push(item);
    }
  } else if (providerIds[category] && page === 1 && limit >= 6 &&
      tmdbResults.filter((item: any) => item.first_air_date >= oneYearIso).length < 4) {
    // A popular series with a new episode may have premiered decades ago.
    // Mix in recent debuts from the same service when the first page is
    // dominated by long-running titles. At most one extra fetch per refresh.
    const premieres = await tmdb(request.path, {
      ...request.params, "first_air_date.gte": oneYearIso, "first_air_date.lte": todayIso,
      "vote_average.gte": 7, "vote_count.gte": 40, page,
    }).catch(() => null);
    const ids = new Set(tmdbResults.map((item: any) => item.id));
    tmdbResults.push(...(premieres?.results ?? []).filter((item: any) => !ids.has(item.id)));
  }
  const editorialSeedGroup = editorialSeedGroupsByTmdbCategory[category];
  const editorialSeeds = editorialSeedGroup
    ? getHomeEditorialSeedItems(editorialSeedGroup)
    : [];
  const providerEditorialSeeds = page === 1 && providerIds[category]
    ? getHomeEditorialProviderSeedItems(category as HomeEditorialProviderKey)
    : [];
  const candidates: (HomeRankableShow & { title: string; externalId: string })[] = [
    ...editorialSeeds,
    ...providerEditorialSeeds,
    ...tmdbResults.map((result: any, index: number) => ({
      ...catalogFromTmdb(result),
      ...(result.first_air_date ? { releaseDate: result.first_air_date } : {}),
      ...(category.startsWith("trending_") ? { trendRank: index + 1 } : {}),
    })),
  ].filter((item) => item.title && item.posterUrl).slice(0, limit * 2);
  // Reuse the upsert lookup to hydrate runtime and season-premiere dates
  // before truncation. A refresh needs no extra provider or per-show calls.
  const [filtered, existing] = await Promise.all([
    providerIds[category] ? filterCatalogItemsToResolvedProvider(category, candidates) : candidates,
    findCatalogRows(candidates).catch((error) => {
      console.warn("[home-catalog] Catalog lookup failed", category, error);
      return null;
    }),
  ]);
  const enriched = filtered.map((item) => {
    const row = existing?.get(catalogRowKey(item));
    if (!row) return item;
    const { runtimeMinutes, premiereDate } = row;
    return {
      ...item,
      showId: row.id,
      ...(runtimeMinutes && runtimeMinutes > 0 ? { runtimeMinutes } : {}),
      ...(premiereDate && (!item.releaseDate || premiereDate > item.releaseDate)
        ? { releaseDate: premiereDate } : {}),
    };
  });
  const lane: HomeLane = providerIds[category] ? "provider"
    : category === "critics_choice" || category === "top_rated" ? "critics"
    : category === "quick_picks" ? "quick"
    : category.startsWith("trending_") || category === "rising_now" ? "heat"
    : ["fresh_premieres", "breakout_premieres", "airing_today"].includes(category) ? "fresh"
    : "discovery";
  const results = rankHomeShows(
    enriched.filter((item) => lane !== "quick" || !item.runtimeMinutes || item.runtimeMinutes <= 42),
    { lane, limit, diversityStrength: category === "hidden_gems" ? 0.2 : 0.1 },
  );
  if (lane === "provider" && page === 1) {
    const firstRecent = results.findIndex((item) => item.releaseDate && item.releaseDate >= oneYearIso &&
      item.releaseDate <= todayIso && (item.tmdbVoteAverage ?? 0) >= 7);
    if (firstRecent >= 5) results.splice(4, 0, ...results.splice(firstRecent, 1));
  }
  if (existing) {
    const catalogUpsert = writeCatalogRows(results, existing).catch((error) => {
      console.warn("[home-catalog] Failed to upsert catalog shows", category, error);
    });
    if (options.deferSideWrites) {
      deferBackgroundWork(catalogUpsert, `home catalog show upsert ${cacheKey}`);
    } else {
      await catalogUpsert;
    }
  }
  const now = Date.now();
  const live = category === "airing_today" || category === "trending_day" || category === "rising_now";
  if (!results.length && cachedRow && Array.isArray(cachedRow.results) && cachedRow.results.length &&
      isHomeCatalogCacheUsableAfterError(cachedRow.expiresAt)) {
    throw new Error("Empty refresh for a populated catalog list");
  }
  // End-of-pagination misses get a short negative cache. A concurrent
  // empty refresh must never replace a successful fetch.
  const expiresAt = now + (results.length ? (live ? 1 : 6) * 3600000 : 60000);
  await db.insert(tmdbListCache)
    .values({ id: createId("tmdblist"), category: cacheKey, results, fetchedAt: now, expiresAt })
    .onConflictDoUpdate({
      target: tmdbListCache.category,
      set: { results, fetchedAt: now, expiresAt },
      setWhere: results.length ? undefined : sql`json_array_length(${tmdbListCache.results}) = 0`,
    });
  return results;
}

const homeCatalogProviderCategories = [
  "netflix",
  "apple_tv",
  "max",
  "disney_plus",
  "hulu",
  "peacock",
  "prime_video",
  "paramount_plus",
  "mgm_plus",
] as const;
// Provider lists only feed rail top-ups on home (there is no dedicated
// provider section), so they stay one TMDB page deep. The discovery
// categories go two pages deep: the client's quality/recency filters keep
// roughly a third to a half of what TMDB lists, and a rail needs ~24
// survivors to be worth scrolling. Responses are projected to the slim rail
// shape, so the deeper lists still ship in fewer bytes than the old ones.
const homeCatalogProviderListLimit = 18;
const homeCatalogDiscoveryListLimit = 30;

// Single source of truth for which lists the batched home catalog serves and
// how deep each is; the cron refreshes exactly these cache rows.
const homeCatalogCategoryPlan: Array<{ category: string; limit: number }> = [
  { category: "rising_now", limit: homeCatalogDiscoveryListLimit },
  { category: "breakout_premieres", limit: homeCatalogDiscoveryListLimit },
  { category: "critics_choice", limit: homeCatalogDiscoveryListLimit },
  { category: "quick_picks", limit: homeCatalogDiscoveryListLimit },
  { category: "airing_today", limit: 20 },
  { category: "trending_day", limit: homeCatalogDiscoveryListLimit },
  { category: "trending_week", limit: homeCatalogDiscoveryListLimit },
  ...homeCatalogProviderCategories.map((category) => ({
    category,
    limit: homeCatalogProviderListLimit,
  })),
];

type HomeCatalogListResult = {
  category: string;
  failed: boolean;
  stale: boolean;
  items: Awaited<ReturnType<typeof getTmdbList>>;
};

async function loadHomeCatalogList(
  category: string,
  limit: number,
  options: TmdbListOptions = {},
  page = 1,
): Promise<HomeCatalogListResult> {
  let stale = false;
  try {
    const items = await getTmdbList(
      category,
      limit,
      page,
      () => {
        stale = true;
      },
      options,
    );
    return {
      category,
      failed: false,
      stale,
      items,
    };
  } catch (error) {
    console.warn("[home-catalog] Failed to load homepage catalog list.", {
      category,
      limit,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      category,
      failed: true,
      stale: false,
      items: [],
    };
  }
}

async function loadCatalogLists(plan: Array<{ category: string; limit: number; page?: number }>) {
  // One indexed read for the whole plan on an edge cache miss. Preserve
  // per-category recovery if a single malformed row breaks batch decoding.
  const keys = plan.map(({ category, limit, page }) => tmdbListKey(category, limit, page));
  const rows = await db.select().from(tmdbListCache)
    .where(inArray(tmdbListCache.category, keys))
    .catch(() => null);
  const cached = rows && new Map(rows.map((row) => [row.category, row]));
  return Promise.all(
    plan.map(({ category, limit, page }, index) =>
      loadHomeCatalogList(category, limit, {
        cachedRow: cached ? cached.get(keys[index]) ?? null : undefined,
      }, page),
    ),
  );
}

// The two search waves use the same lists and rotating pages as individual
// TMDB reads. Bound the fan-out and accept only real discovery sections.
const catalogCategories = new Set([
  ...homeCatalogCategoryPlan.map(({ category }) => category),
  ...Object.keys(genreCategoryIds), "on_the_air", "fresh_premieres", "hidden_gems", "top_rated",
]);
const catalogListArgs = optionalLimitArgs.extend({
  category: z.string().refine((key) => catalogCategories.has(key)),
  page: z.number().int().positive().max(500).optional(),
});
const searchTextArgs = optionalLimitArgs.extend({ text: z.string().trim().max(300) });

const discoverArgs = z.object({
  sections: z.array(z.object({
    category: z.string(),
    page: z.number().int().positive(),
  }).refine(({ category, page }) => SEARCH_DISCOVER_SECTIONS.some(
    (section) => section.category === category && page <= (section.rotatePages ?? 1),
  ))).min(1).max(10).refine((sections) =>
    new Set(sections.map(({ category }) => category)).size === sections.length,
  ),
});

async function getSearchDiscover(args: unknown) {
  const { sections } = discoverArgs.parse(args);
  const lists = await loadCatalogLists(
    sections.map((section) => ({ ...section, limit: DISCOVER_FETCH_LIMIT })),
  );
  const result = Object.fromEntries(
    lists.filter((list) => !list.failed).map((list) => [
      list.category,
      // Keep full ingest metadata only for unmatched shows.
      list.items.map((item) => item.showId ? projectHomeRailShow(item) : item),
    ]),
  );
  return lists.some((list) => list.stale) ? skipRpcEdgeCache(result) : result;
}

async function getHomeCatalog() {
  const results = await loadCatalogLists(homeCatalogCategoryPlan);
  const byCategory = new Map(results.map((result) => [result.category, result] as const));
  const items = (category: string) =>
    projectHomeRailShows(byCategory.get(category)?.items ?? []);
  const failedCategories = results
    .filter((result) => result.failed)
    .map((result) => result.category);
  const staleCategories = results
    .filter((result) => result.stale)
    .map((result) => result.category);

  return {
    risingNow: items("rising_now"),
    breakoutPremieres: items("breakout_premieres"),
    criticsChoice: items("critics_choice"),
    quickPicks: items("quick_picks"),
    airingToday: items("airing_today"),
    trendingDay: items("trending_day"),
    trendingWeek: items("trending_week"),
    providers: Object.fromEntries(
      homeCatalogProviderCategories.map((category) => [category, items(category)]),
    ),
    ...(failedCategories.length > 0 || staleCategories.length > 0
      ? { diagnostics: { failedCategories, staleCategories } }
      : {}),
  };
}

const HOME_CATALOG_REFRESH_CONCURRENCY = 4;

// Refresh the stalest home catalog categories, stalest first, up to
// maxCategories per invocation.
export async function refreshStaleHomeCatalogCategories(maxCategories = 4) {
  const keyFor = (item: { category: string; limit: number }) =>
    tmdbListKey(item.category, item.limit);
  const cacheKeys = homeCatalogCategoryPlan.map(keyFor);
  const rows = await db
    .select({ category: tmdbListCache.category, expiresAt: tmdbListCache.expiresAt })
    .from(tmdbListCache)
    .where(inArray(tmdbListCache.category, cacheKeys));
  const expiresByKey = new Map(rows.map((row) => [row.category, row.expiresAt] as const));

  const now = Date.now();
  const staleEntries = homeCatalogCategoryPlan
    .map((item) => ({ ...item, expiresAt: expiresByKey.get(keyFor(item)) ?? 0 }))
    .filter((item) => !isHomeCatalogCacheFresh(item.expiresAt, now))
    .sort((left, right) => left.expiresAt - right.expiresAt)
    .slice(0, maxCategories);

  // Independent TMDB list fetches; four in flight keeps a 16-category tick
  // well inside the subrequest budget while cutting the wall time ~4x.
  const results = await mapWithConcurrency(staleEntries, HOME_CATALOG_REFRESH_CONCURRENCY, (entry) =>
    loadHomeCatalogList(entry.category, entry.limit, { forceRefresh: true }),
  );

  return {
    checkedCategories: homeCatalogCategoryPlan.length,
    staleCategories: staleEntries.map((entry) => entry.category),
    refreshedCategories: results
      .filter((result) => !result.failed && !result.stale)
      .map((result) => result.category),
    failedCategories: results.filter((result) => result.failed).map((result) => result.category),
  };
}

async function getShowsWithCachedArtworkById(showIds: string[]) {
  if (!showIds.length) {
    return new Map<string, any>();
  }
  const rows = await getShowRowsByIdsChunked(showIds);
  const docs = await attachCachedArtworkToShowRows(rows);
  return new Map(rows.map((show, index) => [show.id, docs[index]] as const));
}

async function buildHomeTasteProfile(history: ReturnType<typeof gatherSignals> | undefined) {
  const genreWeights: Record<string, number> = {};
  const seenKeys = new Set<string>();
  if (!history) return { genreWeights, seenKeys };
  const { seenShowIds, signals, now } = await history;
  const weights = accumulateSignals(signals, now);
  const signalShows = await queryInChunks([...seenShowIds], (chunk) =>
    db.select({
      id: shows.id, genreIds: shows.genreIds,
      source: shows.externalSource, externalId: shows.externalId,
    }).from(shows).where(inArray(shows.id, chunk)),
  );
  for (const show of signalShows) {
    seenKeys.add(show.id);
    seenKeys.add(`${show.source}:${show.externalId}`);
    const genres = show.genreIds ?? [];
    const weight = (weights.get(show.id) ?? 0) / Math.sqrt(Math.max(1, genres.length));
    for (const genre of genres) genreWeights[genre] = (genreWeights[genre] ?? 0) + weight;
  }
  // Saturate broad genres without letting one tentative save dominate.
  for (const genre in genreWeights) genreWeights[genre] = Math.tanh(genreWeights[genre] / 3);
  return { genreWeights, seenKeys };
}

async function fallbackHomeRecommendations(
  history: ReturnType<typeof gatherSignals> | undefined,
  limit: number,
  utcOffsetMinutes?: number,
) {
  const { today } = getUserLocalDayContext(Date.now(), utcOffsetMinutes);
  const year = Number(today.slice(0, 4));
  const [profile, popularRows, lists] = await Promise.all([
    buildHomeTasteProfile(history),
    db.select({
      _id: shows.id, externalSource: shows.externalSource, externalId: shows.externalId,
      title: shows.title, year: shows.year, posterUrl: shows.posterUrl, backdropUrl: shows.backdropUrl,
      genreIds: shows.genreIds, tmdbPopularity: shows.tmdbPopularity,
      tmdbVoteAverage: shows.tmdbVoteAverage, tmdbVoteCount: shows.tmdbVoteCount,
    }).from(shows)
      .orderBy(desc(shows.tmdbPopularity), desc(shows.tmdbVoteCount), desc(shows.updatedAt))
      .limit(Math.max(limit * 8, 80)),
    // Use the exact lists already refreshed by the home cron, including
    // returning series, instead of treating recent maintenance as a premiere.
    loadCatalogLists(homeCatalogCategoryPlan.filter(({ category }) =>
      ["rising_now", "breakout_premieres", "critics_choice", "trending_day"].includes(category),
    )),
  ]);
  // Keep dates from the live lists even when a sparse catalog row for
  // the same show would otherwise reintroduce an unreleased title.
  const catalog = lists.flatMap((list) => list.items);
  const listed = new Set(catalog.map((item) => item.externalId));
  const ranked = rankHomeShows(
    [
      ...catalog,
      ...popularRows.filter((row) => !listed.has(row.externalId)),
    ].filter((show) => show && show.year <= year &&
      (show.year >= year - 7 || show.releaseDate?.slice(0, 4) === String(year)) &&
      (!show.releaseDate || show.releaseDate <= today)),
    {
      lane: "personal",
      now: Date.parse(today),
      genreWeights: profile.genreWeights,
      seenKeys: profile.seenKeys,
      diversityStrength: 0.12,
      limit,
    },
  );
  return projectHomeRailRankedItems(
    ranked.map((show, index) => ({
      _id: show._id,
      show,
      rank: index + 1,
      score: show.homeScore,
    })),
  );
}

function buildShowUpsertPayload(item: any, existing: typeof shows.$inferSelect | undefined, now: number) {
  return {
    externalSource: item.externalSource ?? "tmdb",
    externalId: String(item.externalId),
    title: item.title ?? "Untitled",
    originalTitle: item.originalTitle ?? item.title ?? null,
    year: item.year ?? null,
    overview: item.overview ?? null,
    posterUrl: item.posterUrl ?? existing?.posterUrl ?? null,
    backdropUrl: item.backdropUrl ?? existing?.backdropUrl ?? null,
    genreIds: item.genreIds ?? existing?.genreIds ?? null,
    originalLanguage: item.originalLanguage ?? existing?.originalLanguage ?? null,
    originCountries: item.originCountries ?? existing?.originCountries ?? null,
    tmdbPopularity: item.tmdbPopularity ?? existing?.tmdbPopularity ?? null,
    tmdbVoteAverage: item.tmdbVoteAverage ?? existing?.tmdbVoteAverage ?? null,
    tmdbVoteCount: item.tmdbVoteCount ?? existing?.tmdbVoteCount ?? null,
    searchText: normalizeSearchText(`${item.title ?? ""} ${item.overview ?? ""}`),
    updatedAt: now,
  };
}

// Batched variant of upsertShowFromCatalog: one existence check plus chunked
// multi-row upserts instead of ~3 queries per show. Keeps catalog refreshes
// inside D1/Workers subrequest budgets.
async function upsertShowsFromCatalogBatch(items: any[]) {
  await writeCatalogRows(items, await findCatalogRows(items));
}

function catalogRowKey(item: { externalSource?: string | null; externalId?: string | number | null }) {
  return `${item.externalSource ?? "tmdb"}|${item.externalId}`;
}

async function findCatalogRows(items: any[]) {
  const candidates = items.filter((item) => item?.externalId != null);
  const sources = Array.from(new Set(candidates.map((item) => item.externalSource ?? "tmdb")));
  const existingRows = (
    await Promise.all(
      sources.flatMap((source) => {
        const ids = Array.from(
          new Set(
            candidates
              .filter((item) => (item.externalSource ?? "tmdb") === source)
              .map((item) => String(item.externalId)),
          ),
        );
        return chunkForSqlParams(ids, 1).map((chunk) =>
          db
            .select({
              ...getTableColumns(shows),
              runtimeMinutes: sql<number | null>`coalesce(
                json_extract(${tmdbDetailsCache.payload}, '$.episode_run_time[0]'),
                json_extract(${tmdbDetailsCache.payload}, '$.episodeRunTime'),
                json_extract(${tmdbDetailsCache.payload}, '$.last_episode_to_air.runtime')
              )`,
              // The latest season start remains valid past episode one.
              // TMDB's seasons array is in season order with specials first.
              premiereDate: sql<string | null>`case
                when json_extract(${tmdbDetailsCache.payload}, '$.seasons[#-1].season_number') > 0
                then json_extract(${tmdbDetailsCache.payload}, '$.seasons[#-1].air_date')
              end`,
            })
            .from(shows)
            .leftJoin(tmdbDetailsCache, and(
              eq(shows.externalSource, "tmdb"),
              eq(tmdbDetailsCache.externalSource, shows.externalSource),
              eq(tmdbDetailsCache.externalId, shows.externalId),
            ))
            .where(and(eq(shows.externalSource, source), inArray(shows.externalId, chunk))),
        );
      }),
    )
  ).flat();
  return new Map(existingRows.map((row) => [catalogRowKey(row), row]));
}

async function writeCatalogRows(
  items: any[],
  existingByKey: Awaited<ReturnType<typeof findCatalogRows>>,
) {
  const now = Date.now();
  const seen = new Set<string>();
  const rows: Array<typeof shows.$inferInsert> = [];
  for (const item of items) {
    if (item?.externalId == null) continue;
    const key = catalogRowKey(item);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const existing = existingByKey.get(key);
    rows.push({
      id: existing?.id ?? createId("show"),
      ...buildShowUpsertPayload(item, existing, now),
      createdAt: existing?.createdAt ?? now,
    });
  }

  for (const chunk of chunkForSqlParams(rows, 18)) {
    await db
      .insert(shows)
      .values(chunk)
      .onConflictDoUpdate({
        target: [shows.externalSource, shows.externalId],
        set: {
          title: sql`excluded.title`,
          originalTitle: sql`excluded.original_title`,
          year: sql`excluded.year`,
          overview: sql`excluded.overview`,
          posterUrl: sql`excluded.poster_url`,
          backdropUrl: sql`excluded.backdrop_url`,
          genreIds: sql`excluded.genre_ids`,
          originalLanguage: sql`excluded.original_language`,
          originCountries: sql`excluded.origin_countries`,
          tmdbPopularity: sql`excluded.tmdb_popularity`,
          tmdbVoteAverage: sql`excluded.tmdb_vote_average`,
          tmdbVoteCount: sql`excluded.tmdb_vote_count`,
          searchText: sql`excluded.search_text`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  }
}

async function upsertShowFromCatalog(item: any) {
  const externalSource = item.externalSource ?? "tmdb";
  const externalId = String(item.externalId);
  const existing = await db
    .select()
    .from(shows)
    .where(and(eq(shows.externalSource, externalSource), eq(shows.externalId, externalId)))
    .limit(1);
  const now = Date.now();
  const payload = buildShowUpsertPayload(item, existing[0], now);
  if (existing[0]) {
    await db.update(shows).set(payload).where(eq(shows.id, existing[0].id));
    return existing[0].id;
  }
  const id = createId("show");
  await db.insert(shows).values({ id, ...payload, createdAt: now });
  return id;
}

async function ensureUniqueUsername(username: string, currentUserId: string) {
  const rows = await db.select().from(users).where(eq(users.username, username)).limit(1);
  const existing = rows[0];
  if (existing && existing.id !== currentUserId) {
    throw new ApiError(409, "username_taken", "Username already taken");
  }
}

// ─── User data export ───
// The export is a self-service snapshot of everything the user has put into
// Plotlist, organized by what people actually want out of it (their library,
// diary, reviews, lists, social graph) rather than by internal table. Row ids
// and foreign keys are resolved to titles and usernames, timestamps become
// ISO 8601 strings, and shows carry TMDB/IMDb ids so the file is portable to
// other services.

function exportDate(ms: number | null | undefined) {
  return typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function exportEpisodeCode(seasonNumber: number, episodeNumber: number) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `S${pad(seasonNumber)}E${pad(episodeNumber)}`;
}

// The calendar wants the soonest `limit` events across up to
// RELEASE_CALENDAR_MAX_ITEMS (250) tracked shows — more ids than one
// statement may bind. Each chunk returns its own soonest `limit`, so the
// merged list is re-sorted and trimmed to keep the global window.
async function readUpcomingReleaseEventsForShows(
  showIds: string[],
  fromTs: number,
  limit: number,
) {
  const rows = await queryInChunks(
    showIds,
    (chunk) =>
      db
        .select()
        .from(releaseEvents)
        .where(and(inArray(releaseEvents.showId, chunk), gte(releaseEvents.airDateTs, fromTs)))
        .orderBy(asc(releaseEvents.airDateTs))
        .limit(limit),
    1,
  );
  return rows.sort((left, right) => left.airDateTs - right.airDateTs).slice(0, limit);
}

// Show rows for any number of ids, fanned out over D1's parameter cap.
async function getShowRowsByIdsChunked(showIds: Iterable<string>) {
  return await queryInChunks(showIds, (chunk) =>
    db.select().from(shows).where(inArray(shows.id, chunk)),
  );
}

async function buildExportData(userId: string) {
  const [
    userRows,
    stateRows,
    logRows,
    progressRows,
    reviewRows,
    listRows,
    listFollowRows,
    likeRows,
    commentRows,
    followingRows,
    followerRows,
    followRequestRows,
    blockRows,
    contactRows,
    tasteRows,
  ] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db.select().from(watchStates).where(eq(watchStates.userId, userId)),
    db
      .select()
      .from(watchLogs)
      .where(eq(watchLogs.userId, userId))
      .orderBy(desc(watchLogs.watchedAt)),
    db.select().from(episodeProgress).where(eq(episodeProgress.userId, userId)),
    db
      .select()
      .from(reviews)
      .where(eq(reviews.authorId, userId))
      .orderBy(desc(reviews.createdAt)),
    db.select().from(lists).where(eq(lists.ownerId, userId)).orderBy(desc(lists.updatedAt)),
    db.select().from(listFollows).where(eq(listFollows.userId, userId)),
    db.select().from(likes).where(eq(likes.userId, userId)).orderBy(desc(likes.createdAt)),
    db
      .select()
      .from(comments)
      .where(eq(comments.authorId, userId))
      .orderBy(desc(comments.createdAt)),
    db.select().from(follows).where(eq(follows.followerId, userId)),
    db.select().from(follows).where(eq(follows.followeeId, userId)),
    db.select().from(followRequests).where(eq(followRequests.requesterId, userId)),
    db.select().from(blocks).where(eq(blocks.blockerId, userId)),
    db.select().from(contactSyncEntries).where(eq(contactSyncEntries.ownerId, userId)),
    db
      .select()
      .from(userTastePreferences)
      .where(eq(userTastePreferences.userId, userId))
      .limit(1),
  ]);

  const user = userRows[0] ?? null;
  const taste = tasteRows[0] ?? null;

  const ownedListItemRows: Array<typeof listItems.$inferSelect> = [];
  for (const chunk of chunkForSqlParams(listRows.map((row) => row.id), 1, 80)) {
    ownedListItemRows.push(
      ...(await db.select().from(listItems).where(inArray(listItems.listId, chunk))),
    );
  }

  const followedListRows: Array<typeof lists.$inferSelect> = [];
  for (const chunk of chunkForSqlParams(listFollowRows.map((row) => row.listId), 1, 80)) {
    followedListRows.push(...(await db.select().from(lists).where(inArray(lists.id, chunk))));
  }

  // Likes and comments point at reviews, logs, lists, and comments — often
  // other people's — so resolve those targets into something readable
  // ("a review of X by @y") instead of exporting opaque ids.
  const likedOrCommentedRows = [...likeRows, ...commentRows];
  const targetIdsOfType = (targetType: string) =>
    likedOrCommentedRows
      .filter((row) => row.targetType === targetType)
      .map((row) => row.targetId);

  const targetReviewRows: Array<typeof reviews.$inferSelect> = [];
  for (const chunk of chunkForSqlParams(targetIdsOfType("review"), 1, 80)) {
    targetReviewRows.push(...(await db.select().from(reviews).where(inArray(reviews.id, chunk))));
  }
  const targetLogRows: Array<typeof watchLogs.$inferSelect> = [];
  for (const chunk of chunkForSqlParams(targetIdsOfType("log"), 1, 80)) {
    targetLogRows.push(...(await db.select().from(watchLogs).where(inArray(watchLogs.id, chunk))));
  }
  const targetListRows: Array<typeof lists.$inferSelect> = [];
  for (const chunk of chunkForSqlParams(targetIdsOfType("list"), 1, 80)) {
    targetListRows.push(...(await db.select().from(lists).where(inArray(lists.id, chunk))));
  }
  const targetCommentRows: Array<typeof comments.$inferSelect> = [];
  for (const chunk of chunkForSqlParams(targetIdsOfType("comment"), 1, 80)) {
    targetCommentRows.push(
      ...(await db.select().from(comments).where(inArray(comments.id, chunk))),
    );
  }

  const favoriteShowIds = user?.favoriteShowIds ?? taste?.favoriteShowIds ?? [];

  const showRows = await getShowRowsByIdsChunked([
    ...stateRows.map((row) => row.showId),
    ...logRows.map((row) => row.showId),
    ...progressRows.map((row) => row.showId),
    ...reviewRows.map((row) => row.showId),
    ...ownedListItemRows.map((row) => row.showId),
    ...targetReviewRows.map((row) => row.showId),
    ...targetLogRows.map((row) => row.showId),
    ...favoriteShowIds,
  ]);
  const showById = new Map(showRows.map((row) => [row.id, row]));
  const showRef = (showId: string) => {
    const show = showById.get(showId);
    if (!show) return null;
    return {
      title: show.title,
      year: show.year ?? null,
      tmdbId: show.externalSource === "tmdb" ? show.externalId : null,
      imdbId: show.imdbId || null,
    };
  };

  const referencedUsers = await getUsersByIdsChunked([
    ...followingRows.map((row) => row.followeeId),
    ...followerRows.map((row) => row.followerId),
    ...followRequestRows.map((row) => row.targetId),
    ...blockRows.map((row) => row.blockedId),
    ...followedListRows.map((row) => row.ownerId),
    ...targetReviewRows.map((row) => row.authorId),
    ...targetLogRows.map((row) => row.userId),
    ...targetListRows.map((row) => row.ownerId),
    ...targetCommentRows.map((row) => row.authorId),
    ...contactRows.flatMap((row) => (row.matchedUserId ? [row.matchedUserId] : [])),
  ]);
  const userById = new Map(referencedUsers.map((row) => [row.id, row]));
  const userRef = (referencedUserId: string | null | undefined) => {
    const referenced = referencedUserId ? userById.get(referencedUserId) : null;
    if (!referenced) return null;
    return {
      username: referenced.username ?? null,
      displayName: referenced.displayName ?? referenced.name ?? null,
    };
  };

  const targetReviewById = new Map(targetReviewRows.map((row) => [row.id, row]));
  const targetLogById = new Map(targetLogRows.map((row) => [row.id, row]));
  const targetListById = new Map(targetListRows.map((row) => [row.id, row]));
  const targetCommentById = new Map(targetCommentRows.map((row) => [row.id, row]));
  const describeTarget = (targetType: string, targetId: string) => {
    if (targetType === "review") {
      const review = targetReviewById.get(targetId);
      return review
        ? { type: "review", show: showRef(review.showId), by: userRef(review.authorId) }
        : { type: "review", deleted: true };
    }
    if (targetType === "log") {
      const log = targetLogById.get(targetId);
      return log
        ? { type: "watch log", show: showRef(log.showId), by: userRef(log.userId) }
        : { type: "watch log", deleted: true };
    }
    if (targetType === "list") {
      const list = targetListById.get(targetId);
      return list
        ? { type: "list", title: list.title, by: userRef(list.ownerId) }
        : { type: "list", deleted: true };
    }
    const comment = targetCommentById.get(targetId);
    return comment
      ? { type: "comment", by: userRef(comment.authorId) }
      : { type: "comment", deleted: true };
  };

  // Keyed off the schema enum so the export tracks status renames; rows
  // holding a not-yet-migrated legacy status still land in their own bucket.
  const library: Record<string, unknown[]> = Object.fromEntries(
    watchStatusValues.map((status) => [status, []]),
  );
  for (const row of [...stateRows].sort((left, right) => right.updatedAt - left.updatedAt)) {
    (library[row.status] ??= []).push({
      ...showRef(row.showId),
      statusChangedAt: exportDate(row.updatedAt),
    });
  }

  const progressByShow = new Map<string, Array<typeof episodeProgress.$inferSelect>>();
  for (const row of progressRows) {
    const rows = progressByShow.get(row.showId) ?? [];
    rows.push(row);
    progressByShow.set(row.showId, rows);
  }
  const episodesWatched = Array.from(progressByShow.entries(), ([showId, rows]) => ({
    show: showRef(showId),
    episodeCount: rows.length,
    episodes: rows
      .sort(
        (left, right) =>
          left.seasonNumber - right.seasonNumber || left.episodeNumber - right.episodeNumber,
      )
      .map((row) => ({
        episode: exportEpisodeCode(row.seasonNumber, row.episodeNumber),
        watchedAt: exportDate(row.watchedAt),
      })),
  })).sort((left, right) => right.episodeCount - left.episodeCount);

  const itemsByList = new Map<string, Array<typeof listItems.$inferSelect>>();
  for (const row of ownedListItemRows) {
    const rows = itemsByList.get(row.listId) ?? [];
    rows.push(row);
    itemsByList.set(row.listId, rows);
  }

  return {
    export: {
      app: "Plotlist",
      format: "plotlist-export/2",
      generatedAt: new Date().toISOString(),
      notes:
        "All dates are ISO 8601 (UTC). Shows include TMDB and IMDb ids where known so they can be matched on other services.",
    },
    profile: user
      ? {
          username: user.username ?? null,
          displayName: user.displayName ?? user.name ?? null,
          bio: user.bio ?? null,
          email: user.email ?? null,
          avatarUrl: user.avatarUrl ?? null,
          joinedAt: exportDate(user.createdAt),
          privateAccount: Boolean(user.isPrivate),
          profileVisibility: user.profileVisibility ?? null,
          notificationPreferences: user.notificationPreferences ?? null,
        }
      : null,
    preferences: {
      favoriteShows: favoriteShowIds.map(showRef).filter(Boolean),
      favoriteGenres: user?.favoriteGenres ?? [],
      favoriteThemes: taste?.favoriteThemes ?? [],
      streamingServices: user?.streamingProviders ?? [],
      releaseCalendarProviders: user?.releaseCalendarPreferences?.selectedProviders ?? [],
    },
    summary: {
      showsTracked: stateRows.length,
      episodesWatched: progressRows.length,
      diaryEntries: logRows.length,
      reviews: reviewRows.length,
      lists: listRows.length,
      following: followingRows.length,
      followers: followerRows.length,
    },
    library,
    episodesWatched,
    diary: logRows.map((row) => ({
      watchedAt: exportDate(row.watchedAt),
      // Calendar period ("2024-03-15" / "2024-03" / "2024") for backdated
      // entries whose precision is coarser than an exact timestamp.
      watchedOn: row.watchedOn ?? null,
      datePrecision: row.datePrecision ?? "exact",
      show: showRef(row.showId),
      episode:
        row.seasonNumber != null && row.episodeNumber != null
          ? exportEpisodeCode(row.seasonNumber, row.episodeNumber)
          : null,
      episodeTitle: row.episodeTitle ?? null,
      note: row.note ?? null,
      rating: row.rating ?? null,
      reaction: row.reaction ?? null,
      rewatch: Boolean(row.isRewatch),
    })),
    reviews: reviewRows.map((row) => ({
      show: showRef(row.showId),
      rating: row.rating,
      review: row.reviewText ?? null,
      containsSpoilers: row.spoiler,
      episode:
        row.seasonNumber != null && row.episodeNumber != null
          ? exportEpisodeCode(row.seasonNumber, row.episodeNumber)
          : null,
      episodeTitle: row.episodeTitle ?? null,
      writtenAt: exportDate(row.createdAt),
      editedAt: exportDate(row.updatedAt),
    })),
    lists: listRows.map((list) => ({
      title: list.title,
      description: list.description ?? null,
      visibility: list.isPublic ? "public" : "private",
      createdAt: exportDate(list.createdAt),
      updatedAt: exportDate(list.updatedAt),
      items: (itemsByList.get(list.id) ?? [])
        .sort((left, right) => left.position - right.position)
        .map((item) => ({
          position: item.position,
          ...showRef(item.showId),
          addedAt: exportDate(item.addedAt),
        })),
    })),
    likes: likeRows.map((row) => ({
      likedAt: exportDate(row.createdAt),
      target: describeTarget(row.targetType, row.targetId),
    })),
    comments: commentRows.map((row) => ({
      postedAt: exportDate(row.createdAt),
      comment: row.text,
      on: describeTarget(row.targetType, row.targetId),
    })),
    social: {
      following: [...followingRows]
        .sort((left, right) => right.createdAt - left.createdAt)
        .map((row) => ({ ...userRef(row.followeeId), since: exportDate(row.createdAt) })),
      followers: [...followerRows]
        .sort((left, right) => right.createdAt - left.createdAt)
        .map((row) => ({ ...userRef(row.followerId), since: exportDate(row.createdAt) })),
      pendingFollowRequests: followRequestRows.map((row) => ({
        ...userRef(row.targetId),
        requestedAt: exportDate(row.createdAt),
      })),
      blockedUsers: blockRows.map((row) => ({
        ...userRef(row.blockedId),
        blockedAt: exportDate(row.createdAt),
      })),
      followedLists: listFollowRows.map((row) => {
        const list = followedListRows.find((candidate) => candidate.id === row.listId);
        return {
          title: list?.title ?? null,
          owner: userRef(list?.ownerId),
          followedAt: exportDate(row.createdAt),
        };
      }),
    },
    // Only what the user synced themselves — contact names and invite state.
    // The hashes used internally for matching are omitted.
    contacts: contactRows.map((row) => ({
      name: row.displayName,
      onPlotlist: userRef(row.matchedUserId),
      invitedAt: exportDate(row.invitedAt),
    })),
  };
}

async function getSuggestedUsers(userId: string, limit: number) {
  // Follows, recent candidates, and contact-matched users are independent
  // reads — one wave instead of four serial round trips.
  const [followRows, candidates, contactUsers] = await Promise.all([
    db
      .select({ followeeId: follows.followeeId })
      .from(follows)
      .where(eq(follows.followerId, userId)),
    db
      .select()
      .from(users)
      .orderBy(desc(users.lastSeenAt), desc(users.createdAt))
      .limit(limit * 10),
    getContactMatchedUsers(userId, 60),
  ]);
  const excludedIds = new Set(followRows.map((follow) => follow.followeeId));
  excludedIds.add(userId);
  const suggestionUsers = candidates.filter(
    (candidate) => !excludedIds.has(candidate.id) && Boolean(candidate.username),
  );

  const previews = await buildPersonPreviews(userId, [
    ...contactUsers.filter((candidate) => Boolean(candidate.username)),
    ...suggestionUsers,
  ]);

  return previews
    .filter((candidate) => !candidate.isFollowing)
    .sort((left, right) => {
      const score = (candidate: any) => {
        const profileCompleteness =
          Number(Boolean(candidate.user?.displayName ?? candidate.user?.name)) +
          Number(Boolean(candidate.user?.avatarUrl ?? candidate.avatarUrl)) +
          Number(Boolean(candidate.user?.bio));
        const lastSeenAt = Number(candidate.user?.lastSeenAt ?? candidate.user?._creationTime ?? 0);
        const freshness = Math.max(0, 1 - (Date.now() - lastSeenAt) / (30 * 24 * 60 * 60 * 1000));
        return (
          Number(Boolean(candidate.inContacts)) * 1000 +
          (candidate.mutualCount ?? 0) * 140 +
          Number(Boolean(candidate.followsYou)) * 90 +
          (candidate.sharedShowCount ?? 0) * 55 +
          profileCompleteness * 12 +
          freshness
        );
      };
      const delta = score(right) - score(left);
      if (delta !== 0) {
        return delta;
      }
      return (right.user?.lastSeenAt ?? 0) - (left.user?.lastSeenAt ?? 0);
    })
    .slice(0, limit);
}

function normalizedTasteLabel(value: string | null | undefined) {
  return (value ?? "").trim().toLowerCase();
}

function countOverlap(left: Set<string>, right: Set<string>) {
  let total = 0;
  for (const value of left) {
    if (right.has(value)) {
      total += 1;
    }
  }
  return total;
}

async function getSimilarTasteUserPreviews(userId: string, limit: number) {
  // One wave: the viewer, their library, their follows, and the candidate
  // pool (which carries each candidate's shared watched ids, see
  // loadSimilarTasteCandidates) — previously four serial round trips.
  const [viewerRows, viewerWatchRows, followRows, candidatePool] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db.select({ showId: watchStates.showId }).from(watchStates).where(eq(watchStates.userId, userId)),
    db
      .select({ followeeId: follows.followeeId })
      .from(follows)
      .where(eq(follows.followerId, userId)),
    loadSimilarTasteCandidates(userId, Math.max(limit * 20, 120)),
  ]);
  const viewer = viewerRows[0];
  if (!viewer) {
    return [];
  }

  const viewerShowIds = new Set([
    ...(viewer.favoriteShowIds ?? []),
    ...viewerWatchRows.map((row) => row.showId),
  ]);
  const viewerGenreLabels = new Set(
    (viewer.favoriteGenres ?? []).map(normalizedTasteLabel).filter(Boolean),
  );
  if (viewerShowIds.size === 0 && viewerGenreLabels.size < 2) {
    return [];
  }

  const excludedIds = new Set(followRows.map((follow) => follow.followeeId));
  excludedIds.add(userId);

  const sharedWatchedShowIdsByUser = new Map<string, string[]>();
  const candidateRows: Array<typeof users.$inferSelect> = [];
  for (const { user: candidate, sharedWatchedShowIds } of candidatePool) {
    if (excludedIds.has(candidate.id) || !candidate.username || candidate.isPrivate) continue;
    if (!canViewTasteHistory(candidate.profileVisibility, { isOwnProfile: false, viewerFollowsProfile: false })) continue;
    candidateRows.push(candidate);
    sharedWatchedShowIdsByUser.set(candidate.id, sharedWatchedShowIds);
  }

  if (candidateRows.length === 0) {
    return [];
  }

  const now = Date.now();
  const scored = candidateRows
    .map((candidate) => {
      const candidateGenreLabels = new Set(
        (candidate.favoriteGenres ?? []).map(normalizedTasteLabel).filter(Boolean),
      );
      const sharedShowCount = countSharedShows(
        viewerShowIds,
        candidate.favoriteShowIds,
        sharedWatchedShowIdsByUser.get(candidate.id) ?? [],
      );
      const sharedGenreCount = countOverlap(viewerGenreLabels, candidateGenreLabels);
      const profileCompleteness =
        Number(Boolean(candidate.displayName ?? candidate.name)) +
        Number(Boolean(candidate.avatarUrl ?? candidate.image)) +
        Number(Boolean(candidate.bio));
      const libraryDepth =
        (candidate.countsTotalShows ?? 0) +
        (candidate.countsReviews ?? 0) * 2 +
        (candidate.countsLists ?? 0) * 2;
      const lastSeenAt = Number(candidate.lastSeenAt ?? candidate.createdAt ?? 0);
      const freshness = Math.max(0, 1 - (now - lastSeenAt) / (60 * 24 * 60 * 60 * 1000));
      return {
        candidate,
        sharedShowCount,
        sharedGenreCount,
        score:
          sharedShowCount * 160 +
          sharedGenreCount * 42 +
          Math.min(libraryDepth, 60) +
          profileCompleteness * 8 +
          freshness,
      };
    })
    .filter((item) => item.sharedShowCount > 0 || item.sharedGenreCount >= 2)
    .sort(
      (left, right) =>
        right.score - left.score ||
        right.sharedShowCount - left.sharedShowCount ||
        right.sharedGenreCount - left.sharedGenreCount,
    )
    .slice(0, Math.max(limit * 2, limit));

  if (scored.length === 0) {
    return [];
  }

  const scoreByUserId = new Map(scored.map((item) => [item.candidate.id, item] as const));
  const previews = await buildPersonPreviews(
    userId,
    scored.map((item) => item.candidate),
  );

  return previews
    .map((preview) => {
      const score = scoreByUserId.get(preview.user._id);
      return {
        ...preview,
        sharedShowCount: Math.max(preview.sharedShowCount ?? 0, score?.sharedShowCount ?? 0),
        sharedGenreCount: score?.sharedGenreCount ?? 0,
      };
    })
    .filter(
      (candidate) =>
        !candidate.isFollowing &&
        ((candidate.sharedShowCount ?? 0) > 0 || (candidate.sharedGenreCount ?? 0) >= 2),
    )
    .slice(0, limit);
}

async function deleteAccount(userId: string) {
  const ownedLists = await db.select().from(lists).where(eq(lists.ownerId, userId));
  const ownedListIds = ownedLists.map((item) => item.id);

  if (ownedListIds.length > 0) {
    for (const chunk of chunkForSqlParams(ownedListIds, 1, 80)) {
      await db.delete(listItems).where(inArray(listItems.listId, chunk));
      await db.delete(lists).where(inArray(lists.id, chunk));
    }
  }

  // Before removing follow edges, repair the denormalized counters on the
  // other side of each edge so surviving accounts don't keep phantom
  // followers/following.
  const [followingRows, followerRows] = await Promise.all([
    db
      .select({ followeeId: follows.followeeId })
      .from(follows)
      .where(eq(follows.followerId, userId)),
    db
      .select({ followerId: follows.followerId })
      .from(follows)
      .where(eq(follows.followeeId, userId)),
  ]);
  for (const chunk of chunkForSqlParams(
    Array.from(new Set(followingRows.map((row) => row.followeeId))),
    1,
    80,
  )) {
    await db
      .update(users)
      .set({ countsFollowers: sql`max(0, ${users.countsFollowers} - 1)` })
      .where(inArray(users.id, chunk));
  }
  for (const chunk of chunkForSqlParams(
    Array.from(new Set(followerRows.map((row) => row.followerId))),
    1,
    80,
  )) {
    await db
      .update(users)
      .set({ countsFollowing: sql`max(0, ${users.countsFollowing} - 1)` })
      .where(inArray(users.id, chunk));
  }

  await Promise.all([
    db.delete(episodeProgress).where(eq(episodeProgress.userId, userId)),
    db.delete(watchStates).where(eq(watchStates.userId, userId)),
    db.delete(watchLogs).where(eq(watchLogs.userId, userId)),
    db.delete(reviews).where(eq(reviews.authorId, userId)),
    db.delete(likes).where(eq(likes.userId, userId)),
    db.delete(comments).where(eq(comments.authorId, userId)),
    db.delete(follows).where(eq(follows.followerId, userId)),
    db.delete(follows).where(eq(follows.followeeId, userId)),
    db.delete(followRequests).where(eq(followRequests.requesterId, userId)),
    db.delete(followRequests).where(eq(followRequests.targetId, userId)),
    db.delete(blocks).where(eq(blocks.blockerId, userId)),
    db.delete(blocks).where(eq(blocks.blockedId, userId)),
    db.delete(reports).where(eq(reports.reporterId, userId)),
    db.delete(contactSyncEntries).where(eq(contactSyncEntries.ownerId, userId)),
    db.delete(feedItems).where(eq(feedItems.ownerId, userId)),
    db.delete(feedItems).where(eq(feedItems.actorId, userId)),
    db.delete(pushTokens).where(eq(pushTokens.userId, userId)),
    db.delete(notifications).where(eq(notifications.userId, userId)),
    db.delete(notifications).where(eq(notifications.actorId, userId)),
  ]);
  await db.delete(users).where(eq(users.id, userId));

  return { success: true };
}

async function getShowsByIds(showIds: string[]) {
  if (showIds.length === 0) {
    return [];
  }
  const rows = await getShowRowsByIdsChunked(showIds);
  const byId = new Map(rows.map((row) => [row.id, showToDoc(row)]));
  return showIds.map((id) => byId.get(id)).filter(Boolean);
}

// Old clients filter on "completed"; that now spans the whole watched-through
// tier plus any unmigrated legacy rows. A "finished" filter picks those
// legacy rows up too, since they read as finished everywhere else.
function watchStatusFilterValues(status: string) {
  if (status === "completed") return ["completed", "finished", "caught_up"];
  if (status === "finished") return ["finished", "completed"];
  return [status];
}

async function detailedWatchStates(userId: string, args: any, publicOnly = false) {
  const status = typeof args?.status === "string" ? args.status : undefined;
  const sortBy = parseLibrarySort(args?.sortBy);
  const filterValues = publicOnly ? ["watchlist"] : status ? watchStatusFilterValues(status) : null;
  // A filter on the auto-managed tier is answered from the whole tier so the
  // read-side reconciliation can move rows between tier statuses before the
  // filter applies; otherwise a show stored caught_up with a fresh episode
  // would keep showing under "Caught up" and be missing from "Watching".
  const reconcileTier =
    !publicOnly &&
    (!filterValues ||
      filterValues.some((value) =>
        (WATCH_STATUS_RECONCILABLE_VALUES as readonly string[]).includes(value),
      ));
  const queryValues =
    filterValues && reconcileTier
      ? Array.from(new Set([...filterValues, ...WATCH_STATUS_RECONCILABLE_VALUES]))
      : filterValues;
  const condition = and(
    eq(watchStates.userId, userId),
    queryValues ? inArray(watchStates.status, queryValues as WatchStatus[]) : undefined,
  );
  const byDate = desc(watchStates.updatedAt);
  // A–Z and release year need sort keys across the library, never the
  // overviews and art for every off-screen show. Keep localeCompare's
  // accent/case handling and the existing recency tie-break on the worker.
  const read = async (limit: number | null) => {
    if (sortBy !== "date") {
      return db
        .select({ state: watchStates, show: { title: shows.title, year: shows.year } })
        .from(watchStates)
        .leftJoin(shows, eq(watchStates.showId, shows.id))
        .where(condition)
        .orderBy(byDate);
    }
    const query = db.select().from(watchStates).where(condition).orderBy(byDate);
    const states = await (limit === null ? query : query.limit(limit));
    return states.map((state) => ({ state, show: null }));
  };

  // Only a managed status filter can change membership after reconciliation.
  // In that case apply it to the full tier before deriving page boundaries.
  const filterAfter = reconcileTier && filterValues !== null;
  const entries = sortBy === "date" && !filterAfter
    ? await readPageWindow(args, read)
    : await read(null);
  const states = entries.map((entry) => entry.state);
  if (filterAfter) {
    const { rows } = await readReconciledWatchStatuses(userId, states);
    entries.forEach((entry, index) => {
      entry.state = rows[index];
    });
  }
  const sorted = sortLibraryEntries(
    filterAfter ? entries.filter(({ state }) => filterValues.includes(state.status)) : entries,
    sortBy,
  );
  // For unfiltered pages only the visible rows need corrections, but keep
  // the same library-wide cap as the filter counts, even on later pages.
  const eligible = reconcileTier && !filterAfter
    ? new Set(selectWatchStatesToReconcile(states, WATCH_STATUS_RECONCILE_CAP).map((row) => row.id))
    : null;
  return pageRowsBuilt(sorted, args, async (page) => {
    const toReconcile = page.map(({ state }) => state).filter((row) => eligible?.has(row.id));
    const [showRows, corrected] = await Promise.all([
      getShowRowsByIdsChunked(page.map(({ state }) => state.showId)),
      readReconciledWatchStatuses(userId, toReconcile),
    ]);
    const byId = new Map(showRows.map((show) => [show.id, showToDoc(show)]));
    const byState = new Map(corrected.rows.map((row) => [row.id, row]));
    return page.map(({ state }) => ({
      state: toDoc(byState.get(state.id) ?? state),
      show: byId.get(state.showId) ?? null,
    }));
  });
}

// Aggregate rating summary: count/average plus a 5-bucket distribution
// (index 0 = 1 star … index 4 = 5 stars; half-star ratings round to the
// nearest whole bucket).
function buildRatingStats(ratings: number[]) {
  const histogram = [0, 0, 0, 0, 0];
  for (const rating of ratings) {
    const bucket = Math.min(5, Math.max(1, Math.round(rating)));
    histogram[bucket - 1] += 1;
  }
  return {
    count: ratings.length,
    reviewCount: ratings.length,
    averageRating: ratings.length
      ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length
      : null,
    histogram,
  };
}

async function buildReviewDetails(reviewRows: Array<typeof reviews.$inferSelect>, viewerId?: string) {
  const authorIds = Array.from(new Set(reviewRows.map((review) => review.authorId)));
  const showIds = Array.from(new Set(reviewRows.map((review) => review.showId)));
  // Like totals and the viewer's own like come back aggregated per review,
  // alongside the author/show reads rather than after them.
  const [authorRows, showRows, likeRows] = await Promise.all([
    getUsersByIdsChunked(authorIds),
    getShowRowsByIdsChunked(showIds),
    queryInChunks(
      reviewRows.map((review) => review.id),
      (chunk) =>
        db
          .select({
            targetId: likes.targetId,
            total: count(),
            likedByViewer: viewerId
              ? sql<number>`max(case when ${likes.userId} = ${viewerId} then 1 else 0 end)`
              : sql<number>`0`,
          })
          .from(likes)
          .where(and(eq(likes.targetType, "review"), inArray(likes.targetId, chunk)))
          .groupBy(likes.targetId),
      2,
    ),
  ]);
  const authors = new Map(authorRows.map((user) => [user.id, toClientUser(user)] as const));
  const authorAvatars = new Map(
    authorRows.map((user) => [user.id, user.avatarUrl ?? user.image ?? null] as const),
  );
  const showMap = new Map(showRows.map((show) => [show.id, showToDoc(show)] as const));
  const likeCount = new Map<string, number>();
  const likedByViewer = new Set<string>();
  for (const like of likeRows) {
    likeCount.set(like.targetId, Number(like.total));
    if (Number(like.likedByViewer) === 1) {
      likedByViewer.add(like.targetId);
    }
  }

  return reviewRows.map((review) => ({
    review: toDoc(review),
    author: authors.get(review.authorId) ?? null,
    authorAvatarUrl: authorAvatars.get(review.authorId) ?? null,
    show: showMap.get(review.showId) ?? null,
    likeCount: likeCount.get(review.id) ?? 0,
    likedByViewer: likedByViewer.has(review.id),
  }));
}

const FEED_FALLBACK_MAX_ROWS = 1000;

async function buildFeed(userId: string, args: any, req?: IncomingMessage) {
  const feedPagination = paginationArgs.parse(args ?? {});
  const feedStart = Number(feedPagination.paginationOpts?.cursor ?? 0) || 0;
  const feedNumItems = feedPagination.paginationOpts?.numItems ?? 20;

  // Rows fanned out before a block was created stay in the table but never
  // render for either side. Follow items name a second user (the person who
  // got followed), so those also hide when that user is blocked either way.
  // Cursors are offsets into the block-filtered list, so the read over-
  // fetches a buffer past the requested window instead of loading the whole
  // history (feed_items grows forever with follow count); if blocking eats
  // the entire buffer — rare — fall back to the full read for exactness.
  // The viewer's block set doesn't depend on the rows, so it loads alongside
  // the window read instead of after it.
  const blockedIdsPromise = getViewerBlockedIdSet(userId, req);
  const filterByBlocks = async (rows: (typeof feedItems.$inferSelect)[]) => {
    const blockedIds = await blockedIdsPromise;
    return blockedIds.size === 0
      ? rows
      : rows.filter(
          (row) =>
            !blockedIds.has(row.actorId) &&
            !(row.type === "follow" && blockedIds.has(row.targetId)),
        );
  };

  const fetchLimit = feedStart + feedNumItems * 3 + 20;
  let [windowRows] = await Promise.all([
    db
      .select()
      .from(feedItems)
      .where(eq(feedItems.ownerId, userId))
      .orderBy(desc(feedItems.timestamp))
      .limit(fetchLimit),
    // Surface a block-read failure here, as the serial version did.
    blockedIdsPromise,
  ]);
  let tableExhausted = windowRows.length < fetchLimit;
  let feedRows = await filterByBlocks(windowRows);
  if (!tableExhausted && feedRows.length < feedStart + feedNumItems + 1) {
    // Blocking ate the buffer: widen the window rather than reading the
    // whole history (a heavy follower's feed_items runs to tens of
    // thousands of rows). If even the wide window can't fill the page the
    // cursor just reports "more available" and the next request re-reads.
    const fallbackLimit = Math.min(FEED_FALLBACK_MAX_ROWS, Math.max(fetchLimit * 5, 400));
    windowRows = await db
      .select()
      .from(feedItems)
      .where(eq(feedItems.ownerId, userId))
      .orderBy(desc(feedItems.timestamp))
      .limit(fallbackLimit);
    tableExhausted = windowRows.length < fallbackLimit;
    feedRows = await filterByBlocks(windowRows);
  }
  // Resolve entities only for the requested page — offsets still come from
  // the filtered list so cursors stay stable across pages.
  const pageFeedRows = feedRows.slice(feedStart, feedStart + feedNumItems);
  const actorIds = Array.from(new Set(pageFeedRows.map((row) => row.actorId)));
  const showIds = Array.from(
    new Set(pageFeedRows.map((row) => row.showId).filter((id): id is string => Boolean(id))),
  );
  const reviewIds = pageFeedRows.filter((row) => row.type === "review").map((row) => row.targetId);
  const logIds = pageFeedRows.filter((row) => row.type === "log").map((row) => row.targetId);
  const followedUserIds = pageFeedRows.filter((row) => row.type === "follow").map((row) => row.targetId);
  const listIds = pageFeedRows.filter((row) => row.type === "list").map((row) => row.targetId);
  const [actorRows, showRows, reviewRows, logRows, followedUserRows, listRows] = await Promise.all([
    actorIds.length ? db.select().from(users).where(inArray(users.id, actorIds)) : [],
    showIds.length ? db.select().from(shows).where(inArray(shows.id, showIds)) : [],
    reviewIds.length ? db.select().from(reviews).where(inArray(reviews.id, reviewIds)) : [],
    logIds.length ? db.select().from(watchLogs).where(inArray(watchLogs.id, logIds)) : [],
    followedUserIds.length ? db.select().from(users).where(inArray(users.id, followedUserIds)) : [],
    listIds.length ? db.select(listDocColumns).from(lists).where(inArray(lists.id, listIds)) : [],
  ]);
  const actors = new Map(actorRows.map((user) => [user.id, toClientUser(user)] as const));
  const showMap = new Map(showRows.map((show) => [show.id, showToDoc(show)] as const));
  const reviewMap = new Map(reviewRows.map((review) => [review.id, toDoc(review)] as const));
  const logMap = new Map(logRows.map((log) => [log.id, toDoc(log)] as const));
  const followedUserMap = new Map(followedUserRows.map((user) => [user.id, toClientUser(user)] as const));
  // Lists made private after fan-out stop rendering; the client drops rows
  // whose list resolved to null.
  const listMap = new Map(
    // listToDoc, not toDoc: feed readers are followers, so the smart-list
    // query vector (~30KB) and owner-private exclusions must not ride along.
    listRows.filter((list) => list.isPublic).map((list) => [list.id, listToDoc(list)] as const),
  );
  const page = pageFeedRows.map((item) => ({
    ...toDoc(item),
    actor: actors.get(item.actorId) ?? null,
    show: item.showId ? showMap.get(item.showId) ?? null : null,
    review: item.type === "review" ? reviewMap.get(item.targetId) ?? null : null,
    log: item.type === "log" ? logMap.get(item.targetId) ?? null : null,
    followedUser: item.type === "follow" ? followedUserMap.get(item.targetId) ?? null : null,
    list: item.type === "list" ? listMap.get(item.targetId) ?? null : null,
  }));
  const feedNext = feedStart + pageFeedRows.length;
  return {
    page,
    continueCursor: String(feedNext),
    // With a bounded window, unread rows past the buffer mean there is
    // always more to load; only an exhausted read can prove the end. The
    // one exception is an empty page from the widened fallback window —
    // the cursor can't advance, so that has to read as the end too.
    isDone: tableExhausted ? feedNext >= feedRows.length : pageFeedRows.length === 0,
  };
}

async function buildWatchLogActivity(userId: string, args: any) {
  const parsed = z
    .object({
      userId: z.string(),
      limit: z.number().int().positive().optional(),
    })
    .parse(args ?? {});
  const limit = Math.min(parsed.limit ?? 60, 160);

  // The newest `limit` of the merged stream can hold at most `limit` rows
  // from either source, so each read stops at limit + 1 — the extra row is
  // what keeps hasMore exact when one source alone overflows the page.
  const [logRows, reviewRows] = await Promise.all([
    db
      .select()
      .from(watchLogs)
      .where(eq(watchLogs.userId, userId))
      .orderBy(desc(watchLogs.watchedAt))
      .limit(limit + 1),
    db
      .select()
      .from(reviews)
      .where(eq(reviews.authorId, userId))
      .orderBy(desc(reviews.createdAt))
      .limit(limit + 1),
  ]);

  const merged = [
    ...logRows.map((log) => ({ type: "log" as const, timestamp: log.watchedAt, row: log })),
    ...reviewRows.map((review) => ({
      type: "review" as const,
      timestamp: review.createdAt,
      row: review,
    })),
  ].sort((left, right) => right.timestamp - left.timestamp);
  const pageEntries = merged.slice(0, limit);

  // Shows only for the entries actually returned.
  const showRows = await getShowRowsByIdsChunked(pageEntries.map((entry) => entry.row.showId));
  const showMap = new Map(showRows.map((show) => [show.id, showToDoc(show)] as const));

  const items = pageEntries.map((entry) =>
    entry.type === "log"
      ? {
          id: entry.row.id,
          type: "log" as const,
          timestamp: entry.timestamp,
          show: showMap.get(entry.row.showId) ?? null,
          log: toDoc(entry.row),
        }
      : {
          id: entry.row.id,
          type: "review" as const,
          timestamp: entry.timestamp,
          show: showMap.get(entry.row.showId) ?? null,
          review: toDoc(entry.row),
        },
  );

  return {
    items,
    hasMore: merged.length > limit,
  };
}

function parsePaginationWindow(args: any) {
  const parsed = paginationArgs.parse(args ?? {});
  const offset = Math.max(0, Number(parsed.paginationOpts?.cursor ?? 0) || 0);
  const numItems = Math.min(Math.max(1, parsed.paginationOpts?.numItems ?? 20), 100);
  return { offset, numItems };
}

// Shared gate for "list things belonging to user X" endpoints: resolves the
// profile user and returns null when the viewer may not see their content
// (blocked either way, or private account without an approved follow).
async function getVisibleProfileAudience(viewerId: string | null, userId: string) {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const profileUser = rows[0];
  if (!profileUser) {
    return null;
  }
  const audience = await getProfileAudience(viewerId, profileUser);
  return audience.canViewContent ? { profileUser, audience } : null;
}

const EMPTY_PAGE = {
  page: [],
  results: [],
  continueCursor: "0",
  isDone: true,
};

// Drops rows authored by users with a block in either direction relative to
// the viewer. Signed-out viewers see everything.
async function filterRowsByBlockedAuthors<T>(
  viewerId: string | null,
  rows: T[],
  getAuthorId: (row: T) => string,
): Promise<T[]> {
  if (!viewerId || rows.length === 0) {
    return rows;
  }
  const blockedIds = await getBlockedEitherWayIdSet(viewerId, rows.map(getAuthorId));
  if (blockedIds.size === 0) {
    return rows;
  }
  return rows.filter((row) => !blockedIds.has(getAuthorId(row)));
}

// Interacting with someone's content is refused once a block exists in
// either direction. Reads the same as a deleted target so blocks stay quiet.
async function assertTargetOwnerNotBlocked(
  viewerId: string,
  targetType: string,
  targetId: string,
) {
  const target = await resolveTargetOwner(targetType, targetId);
  if (!target || target.ownerId === viewerId) {
    return;
  }
  const block = await getBlockStatus(viewerId, target.ownerId);
  if (isBlockedEitherWay(block)) {
    throw new ApiError(404, "target_not_found", "That content is no longer available");
  }
}

// Clears the "wants to follow you" inbox row once its request is withdrawn,
// declined, accepted, or severed by a block.
async function removeFollowRequestNotification(targetUserId: string, requesterId: string) {
  await db
    .delete(notifications)
    .where(
      and(
        eq(notifications.userId, targetUserId),
        eq(notifications.dedupeKey, `follow_request:${requesterId}`),
      ),
    );
}

// Converts a pending follow request into a follow edge. Deleting the request
// row first (with returning) makes concurrent accepts idempotent: only the
// call that removed the row creates the edge and touches counters.
async function acceptFollowRequestEdge(
  target: typeof users.$inferSelect,
  requesterId: string,
) {
  const deletedRequest = await db
    .delete(followRequests)
    .where(
      and(eq(followRequests.requesterId, requesterId), eq(followRequests.targetId, target.id)),
    )
    .returning({ id: followRequests.id });
  await removeFollowRequestNotification(target.id, requesterId);
  if (deletedRequest.length === 0) {
    return false;
  }

  const inserted = await db
    .insert(follows)
    .values({
      id: createId("follow"),
      followerId: requesterId,
      followeeId: target.id,
      createdAt: Date.now(),
    })
    .onConflictDoNothing({ target: [follows.followerId, follows.followeeId] })
    .returning({ id: follows.id });
  if (inserted.length === 0) {
    return false;
  }

  await Promise.all([
    db
      .update(users)
      .set({ countsFollowing: sql`${users.countsFollowing} + 1` })
      .where(eq(users.id, requesterId)),
    db
      .update(users)
      .set({ countsFollowers: sql`${users.countsFollowers} + 1` })
      .where(eq(users.id, target.id)),
  ]);
  // The accepted-request notification rides past the response.
  deferBackgroundWork(notifyFollowAccepted(target, requesterId), "follow accepted notification");
  return true;
}

// Removes a follow edge in one direction, keeping the denormalized counters
// honest. Used when a block severs the relationship.
async function severFollowEdge(followerId: string, followeeId: string) {
  const deleted = await db
    .delete(follows)
    .where(and(eq(follows.followerId, followerId), eq(follows.followeeId, followeeId)))
    .returning({ id: follows.id });
  if (deleted.length === 0) {
    return;
  }
  await Promise.all([
    db
      .update(users)
      .set({ countsFollowing: sql`max(0, ${users.countsFollowing} - 1)` })
      .where(eq(users.id, followerId)),
    db
      .update(users)
      .set({ countsFollowers: sql`max(0, ${users.countsFollowers} - 1)` })
      .where(eq(users.id, followeeId)),
  ]);
}

// Follower/following pages are cut in SQL (LIMIT/OFFSET via the numeric
// cursor the client already sends) so large accounts never pull their whole
// edge list into worker memory. Relationship flags are computed for the
// authenticated viewer; self rows stay in the list flagged isSelf.
async function listFollowsPage(input: {
  args: any;
  column: "followerId" | "followeeId";
  userId: string;
  viewerId: string;
}) {
  const { offset, numItems } = parsePaginationWindow(input.args);
  const matchColumn = input.column === "followeeId" ? follows.followeeId : follows.followerId;
  const otherColumn = input.column === "followeeId" ? follows.followerId : follows.followeeId;

  const rows = await db
    .select({ otherId: otherColumn, createdAt: follows.createdAt })
    .from(follows)
    .where(eq(matchColumn, input.userId))
    .orderBy(desc(follows.createdAt))
    .limit(numItems + 1)
    .offset(offset);

  const pageEdges = rows.slice(0, numItems);
  const userRows = pageEdges.length > 0 ? await getUsersByIdsChunked(pageEdges.map((row) => row.otherId)) : [];
  const userById = new Map(userRows.map((row) => [row.id, row] as const));
  const orderedUsers = pageEdges
    .map((edge) => userById.get(edge.otherId))
    .filter((row): row is typeof users.$inferSelect => Boolean(row));

  const previews = await buildPersonPreviews(input.viewerId, orderedUsers, {
    includeViewer: true,
  });

  return {
    page: previews,
    results: previews,
    continueCursor: String(offset + pageEdges.length),
    isDone: rows.length <= numItems,
  };
}

// Worst-case bound so a mega account can't stall its own write request
// indefinitely; followers beyond it still see the activity on the actor's
// profile. Sized for Workers Paid subrequest limits with room to spare.
const FEED_FANOUT_MAX_FOLLOWERS = 5000;
// D1 statements grouped per batch() call — one network round-trip per group.
const FEED_FANOUT_STATEMENTS_PER_BATCH = 40;

async function addFeedForFollowers(
  actorId: string,
  type: "review" | "log" | "follow" | "list",
  targetId: string,
  showId: string | null,
  timestamp: number,
) {
  const followerRows = await db
    .select({ followerId: follows.followerId })
    .from(follows)
    .where(eq(follows.followeeId, actorId))
    .orderBy(desc(follows.createdAt))
    .limit(FEED_FANOUT_MAX_FOLLOWERS);
  const ownerIds = Array.from(new Set([actorId, ...followerRows.map((row) => row.followerId)]));
  if (ownerIds.length === 0) {
    return;
  }
  const feedRows = ownerIds.map((ownerId) => ({
    id: createId("feed"),
    ownerId,
    actorId,
    type,
    targetId,
    showId,
    timestamp,
    createdAt: Date.now(),
  }));
  const statements = chunkForSqlParams(feedRows, 8).map((chunk) =>
    db.insert(feedItems).values(chunk),
  );
  for (let i = 0; i < statements.length; i += FEED_FANOUT_STATEMENTS_PER_BATCH) {
    const group = statements.slice(i, i + FEED_FANOUT_STATEMENTS_PER_BATCH);
    await db.batch(group as [(typeof statements)[number], ...(typeof statements)[number][]]);
  }
}

// Admin "delete" resolution removes the reported content itself (the admin UI
// promises exactly that), mirroring the owner-initiated delete paths plus the
// dangling comments/likes those paths leave behind.
async function deleteReportedContent(targetType: string, targetId: string) {
  if (targetType === "review") {
    await db.delete(reviews).where(eq(reviews.id, targetId));
    await db.delete(comments).where(and(eq(comments.targetType, "review"), eq(comments.targetId, targetId)));
    await db.delete(likes).where(and(eq(likes.targetType, "review"), eq(likes.targetId, targetId)));
    await db.delete(feedItems).where(and(eq(feedItems.type, "review"), eq(feedItems.targetId, targetId)));
    return;
  }
  if (targetType === "log") {
    await db.delete(watchLogs).where(eq(watchLogs.id, targetId));
    await db.delete(comments).where(and(eq(comments.targetType, "log"), eq(comments.targetId, targetId)));
    await db.delete(likes).where(and(eq(likes.targetType, "log"), eq(likes.targetId, targetId)));
    await db.delete(feedItems).where(and(eq(feedItems.type, "log"), eq(feedItems.targetId, targetId)));
    return;
  }
  if (targetType === "list") {
    await db.delete(listItems).where(eq(listItems.listId, targetId));
    await db.delete(listFollows).where(eq(listFollows.listId, targetId));
    await db.delete(comments).where(and(eq(comments.targetType, "list"), eq(comments.targetId, targetId)));
    await db.delete(likes).where(and(eq(likes.targetType, "list"), eq(likes.targetId, targetId)));
    await db.delete(feedItems).where(and(eq(feedItems.type, "list"), eq(feedItems.targetId, targetId)));
    await db.delete(lists).where(eq(lists.id, targetId));
    return;
  }
  if (targetType === "comment") {
    await db.delete(comments).where(eq(comments.id, targetId));
  }
  // "user" reports resolve without deletion; account removal stays a
  // deliberate, separate action.
}

// The slice of a show row the continue cards render (title, art, identity).
// Overviews, search text and popularity stats never reach the rail, and ten
// of them per payload were most of its bytes.
const continueShowFields = {
  id: shows.id,
  externalSource: shows.externalSource,
  externalId: shows.externalId,
  title: shows.title,
  year: shows.year,
  posterUrl: shows.posterUrl,
  backdropUrl: shows.backdropUrl,
  genreIds: shows.genreIds,
};

type ContinueShow = Pick<typeof shows.$inferSelect, keyof typeof continueShowFields>;

function toContinueShowDoc(show: ContinueShow) {
  return {
    _id: show.id,
    id: show.id,
    externalSource: show.externalSource,
    externalId: show.externalId,
    title: show.title,
    year: show.year,
    posterUrl: show.posterUrl,
    backdropUrl: show.backdropUrl,
    genreIds: show.genreIds,
  };
}

// One continue-surface candidate: the pure per-show core
// (lib/continueCandidateBuilder) plus the slim show doc the cards render and
// the identifiers enrichment needs.
type ContinueCandidate = ContinueCandidateCore & {
  show: ReturnType<typeof toContinueShowDoc>;
  externalSource: string | null;
  externalId: string | null;
};

const CONTINUE_DAY_MS = 24 * 60 * 60 * 1000;
// Release events from this many days back still describe a "new" episode
// (and, for a US evening, keep today's drop in view: release rows are keyed
// to UTC midnight, which is *before* the user's local midnight).
const CONTINUE_RELEASE_LOOKBACK_DAYS = 14;

// Load and reconcile every show that can appear on a continue surface. This
// is where stored statuses lazily catch up with reality: a caught-up show
// whose next episode released flips back to watching, a caught-up show that
// got canceled flips to finished, a finished show with a revival flips back
// to caught_up/watching, and unmigrated legacy "completed" rows resolve —
// each divergence is written back (best-effort, in the background, original
// updatedAt kept so metadata flips don't fake user activity).
//
// Two D1 round trips: the status groups in one batch, then shows (joined to
// a slim projection of their cached details), progress rows and nearby
// release events in a second batch. Enrichment adds a third for the season
// cache.
async function loadContinueCandidates(
  userId: string,
  utcOffsetMinutes: number | null,
  { includePausedDropped }: { includePausedDropped: boolean },
) {
  const statusGroups: Array<{ statuses: string[]; limit: number }> = [
    { statuses: ["watching"], limit: 50 },
    { statuses: ["caught_up"], limit: 30 },
    { statuses: ["finished", "completed"], limit: 30 },
    ...(includePausedDropped
      ? [
          { statuses: ["paused"], limit: 25 },
          { statuses: ["dropped"], limit: 25 },
        ]
      : []),
  ];
  const groupQueries = statusGroups.map((group) =>
    db
      .select()
      .from(watchStates)
      .where(
        and(
          eq(watchStates.userId, userId),
          inArray(
            watchStates.status,
            group.statuses as Array<typeof watchStates.$inferSelect.status>,
          ),
        ),
      )
      .orderBy(desc(watchStates.updatedAt))
      .limit(group.limit),
  );
  const groupRows = (await db.batch(
    groupQueries as [(typeof groupQueries)[number], ...(typeof groupQueries)[number][]],
  )) as Array<Array<typeof watchStates.$inferSelect>>;
  const rows = groupRows.flat();
  const now = Date.now();
  // Release days resolve in the user's timezone; the worker clock runs UTC,
  // which would surface tomorrow's episodes as "tonight" for US evenings.
  const { today, todayStartTs } = getUserLocalDayContext(now, utcOffsetMinutes);
  const day = {
    today,
    utcOffsetMinutes:
      typeof utcOffsetMinutes === "number" && Number.isFinite(utcOffsetMinutes)
        ? utcOffsetMinutes
        : null,
  };
  const releasedSince =
    addDaysToDateOnlyString(today, -CONTINUE_RELEASE_LOOKBACK_DAYS) ?? today;
  const enrichmentContext: UpNextEnrichmentContext = {
    now,
    today,
    utcOffsetMinutes: day.utcOffsetMinutes,
    releasedSince,
  };
  if (rows.length === 0) {
    return { candidates: [] as ContinueCandidate[], now, enrichmentContext };
  }

  const showIds = Array.from(new Set(rows.map((row) => row.showId)));
  const showChunks = chunkForSqlParams(showIds, 1);
  // One parameter is the user id.
  const scopedChunks = chunkForSqlParams(showIds, 1, 88);
  const lookbackStartTs =
    todayStartTs - (CONTINUE_RELEASE_LOOKBACK_DAYS + 1) * CONTINUE_DAY_MS;
  const showStatements = showChunks.map((chunk) =>
    db
      .select({ show: continueShowFields, ...progressDetailFields })
      .from(shows)
      .leftJoin(tmdbDetailsCache, showDetailJoin)
      .where(inArray(shows.id, chunk)),
  );
  // Continue needs gaps and a viewer's latest activity, but the individual
  // watch timestamps don't affect ordering within a show. Group by series
  // before crossing D1 so a long history doesn't hydrate thousands of rows.
  const progressStatements = scopedChunks.map((chunk) =>
    db
      .select({
        showId: episodeProgress.showId,
        lastWatchedAt: sql<number>`max(${episodeProgress.watchedAt})`.as("last_watched_at"),
        positions: sql<string>`json_group_array(json_array(
          ${episodeProgress.seasonNumber}, ${episodeProgress.episodeNumber}
        ))`.as("positions"),
      })
      .from(episodeProgress)
      .where(
        and(eq(episodeProgress.userId, userId), inArray(episodeProgress.showId, chunk)),
      )
      .groupBy(episodeProgress.showId),
  );
  const releaseStatements = scopedChunks.map((chunk) =>
    db
      .select()
      .from(releaseEvents)
      .where(
        and(
          inArray(releaseEvents.showId, chunk),
          gte(releaseEvents.airDateTs, lookbackStartTs),
        ),
      ),
  );
  const statements = [...showStatements, ...progressStatements, ...releaseStatements];
  const results = (await db.batch(
    statements as [(typeof statements)[number], ...(typeof statements)[number][]],
  )) as unknown[][];
  let cursor = 0;
  const take = <T>(count: number): T[] => {
    const slice = results.slice(cursor, cursor + count) as T[][];
    cursor += count;
    return slice.flat();
  };
  const showRows = take<
    Awaited<ReturnType<(typeof showStatements)[number]["execute"]>>[number]
  >(showStatements.length);
  const progressRows = take<
    Awaited<ReturnType<(typeof progressStatements)[number]["execute"]>>[number]
  >(progressStatements.length);
  const releaseRows = take<typeof releaseEvents.$inferSelect>(releaseStatements.length);

  const showById = new Map<string, ContinueShow>();
  const detailsByShowId = new Map<string, unknown>();
  for (const row of showRows) {
    showById.set(row.show.id, row.show);
    const payload = slimDetailPayloadFromFields(row);
    if (payload !== undefined) {
      detailsByShowId.set(row.show.id, payload);
    }
  }
  const releaseRowsByShowId = new Map<string, Array<typeof releaseEvents.$inferSelect>>();
  for (const event of releaseRows) {
    const existing = releaseRowsByShowId.get(event.showId) ?? [];
    existing.push(event);
    releaseRowsByShowId.set(event.showId, existing);
  }
  const progressByShow = new Map(progressRows.map((row) => [row.showId, row]));

  const statusWriteBacks: ReturnType<typeof statusCorrection>[] = [];
  const candidates: ContinueCandidate[] = [];
  for (const row of rows) {
    const show = showById.get(row.showId);
    if (!show) continue;
    const progress = progressByShow.get(show.id);
    const positions: [number, number][] = progress ? JSON.parse(progress.positions) : [];
    const core = buildContinueCandidate({
      state: {
        id: row.id,
        showId: row.showId,
        status: row.status as LegacyWatchStatus,
        updatedAt: row.updatedAt,
      },
      detailPayload: show.externalSource === "tmdb" ? detailsByShowId.get(show.id) : undefined,
      progressEpisodes: positions.map(([seasonNumber, episodeNumber]) => ({ seasonNumber, episodeNumber })),
      lastWatchedAt: progress?.lastWatchedAt,
      releaseEvents: releaseRowsByShowId.get(show.id) ?? [],
      day,
      releasedSince,
      now,
    });
    if (core.statusChanged && statusWriteBacks.length < WATCH_STATUS_RECONCILE_WRITE_CAP) {
      statusWriteBacks.push(statusCorrection(row.id, row.status, core.status, row.updatedAt));
    }
    candidates.push({
      ...core,
      show: toContinueShowDoc(show),
      externalSource: show.externalSource,
      externalId: show.externalId,
    });
  }

  if (statusWriteBacks.length > 0) {
    // Bounded and best-effort: the read already computed the truth, the
    // write-back just persists it for the next surface that trusts the row.
    // One batch, off the response path.
    deferBackgroundWork(
      db.batch(
        statusWriteBacks as [ReturnType<typeof statusCorrection>, ...ReturnType<typeof statusCorrection>[]],
      ),
      "watch status reconciliation",
    );
  }

  return { candidates, now, enrichmentContext };
}

function stripContinueCandidate({
  externalSource: _externalSource,
  externalId: _externalId,
  stateUpdatedAt: _stateUpdatedAt,
  statusChanged: _statusChanged,
  nextEpisodeUnverified: _nextEpisodeUnverified,
  ...entry
}: ContinueCandidate) {
  return entry;
}

export const queryHandlers: Record<string, RpcHandler> = {
  "auth:isAuthenticated": async ({ req }) => {
    const user = await getOptionalAuthUser(req);
    return user !== null;
  },
  "users:me": async ({ req }) => {
    // The counts only need the id, so they start on the access token's claim
    // alongside the user-row lookup; they're used only once that row
    // confirms the same user.
    const claimedUserId = await getAccessTokenUserId(req);
    const claimedCounts = claimedUserId ? getUserLibraryCounts(claimedUserId) : null;
    // Handled below if the claim goes unused (e.g. no user row).
    claimedCounts?.catch(() => undefined);
    const user = await getOptionalAuthUser(req);
    if (!user) return null;
    const libraryCounts =
      claimedCounts && claimedUserId === user.id
        ? await claimedCounts
        : await getUserLibraryCounts(user.id);
    return {
      ...toClientUser(user),
      // Server-authoritative Pro flag (webhook-maintained proUntil); the
      // client combines this with the RevenueCat SDK for gating UX.
      isPro: userHasPro(user),
      // Self-only boolean so onboarding can skip the phone step; the hash
      // itself still never leaves the server.
      hasVerifiedPhone: Boolean(user.phoneHash),
      countsReviews: libraryCounts.reviews,
      countsLists: libraryCounts.lists,
      countsWatchlist: libraryCounts.watchlist,
      countsWatching: libraryCounts.watching,
      countsCaughtUp: libraryCounts.caughtUp,
      countsFinished: libraryCounts.finished,
      countsPaused: libraryCounts.paused,
      countsCompleted: libraryCounts.completed,
      countsDropped: libraryCounts.dropped,
      countsTotalShows: libraryCounts.total,
    };
  },
  "users:exportData": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await buildExportData(user.id);
  },
  "users:suggested": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = optionalLimitArgs.parse(args ?? {});
    return await getSuggestedUsers(user.id, Math.min(parsed.limit ?? 6, 20));
  },
  "users:profile": async ({ args, req }) => {
    const userId = z.object({ userId: z.string() }).parse(args ?? {}).userId;
    const [rows, viewer] = await Promise.all([
      db.select().from(users).where(eq(users.id, userId)).limit(1),
      getOptionalAuthUser(req),
    ]);
    return rows[0] ? await buildUserProfile(rows[0], viewer) : null;
  },
  "users:search": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ text: z.string(), limit: z.number().optional() }).parse(args ?? {});
    const text = parsed.text.trim();
    if (text.length < 2) {
      return [];
    }
    const limit = Math.min(parsed.limit ?? 20, 50);
    // Over-fetch so ranking has real candidates to reorder — with exactly
    // `limit` rows in arbitrary DB order, prefix matches buried past the
    // limit would never surface.
    const candidateCap = Math.min(limit * 3, 90);
    // Primary pass: index-range prefix scans on the normalized search_text
    // and the lowercase username — both index-backed, so the common
    // first-name/handle query never touches the old triple substring scan.
    // The contains scan still runs when prefixes come up short (last-name
    // searches, mid-word fragments), concentrating the full-scan cost on the
    // queries that actually need it.
    const normalizedQuery = normalizeSearchText(text);
    const prefixRows =
      normalizedQuery.length >= 2
        ? await db
            .select()
            .from(users)
            .where(
              or(
                and(
                  gte(users.searchText, normalizedQuery),
                  lt(users.searchText, `${normalizedQuery}\uffff`),
                ),
                and(
                  gte(users.username, normalizedQuery),
                  lt(users.username, `${normalizedQuery}\uffff`),
                ),
              ),
            )
            .limit(candidateCap)
        : [];
    let rows = prefixRows;
    if (rows.length < limit) {
      const containsRows = await db
        .select()
        .from(users)
        .where(
          or(
            ilikeContains(users.username, text),
            ilikeContains(users.displayName, text),
            ilikeContains(users.name, text),
          ),
        )
        .limit(candidateCap);
      const seenIds = new Set(rows.map((row) => row.id));
      rows = [...rows, ...containsRows.filter((row) => !seenIds.has(row.id))].slice(
        0,
        candidateCap,
      );
    }
    const previews = await buildPersonPreviews(user.id, rows);
    return rankPeopleSearchResults(previews, text).slice(0, limit);
  },
  "users:getShowsById": async ({ args }) => {
    const parsed = z.object({ showIds: z.array(z.string().min(1).max(128)).max(500) }).parse(args ?? {});
    return await getShowsByIds(parsed.showIds);
  },
  "contacts:getStatus": async ({ req }) => {
    const userId = await requireAuthUserId(req);
    return await getContactStatus(userId);
  },
  "contacts:getMatches": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = optionalLimitArgs.parse(args ?? {});
    return await getContactMatches(user.id, Math.min(parsed.limit ?? 12, 30));
  },
  "contacts:getInviteCandidates": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = optionalLimitArgs.parse(args ?? {});
    return await getInviteCandidates(user.id, Math.min(parsed.limit ?? 20, 50));
  },
  "contacts:searchInviteCandidates": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ text: z.string(), limit: z.number().optional() }).parse(args ?? {});
    return await searchInviteCandidates(user.id, parsed.text, Math.min(parsed.limit ?? 20, 50));
  },
  "follows:isFollowing": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ userId: z.string() }).parse(args ?? {});
    const rows = await db
      .select()
      .from(follows)
      .where(and(eq(follows.followerId, user.id), eq(follows.followeeId, parsed.userId)))
      .limit(1);
    return rows.length > 0;
  },
  "follows:getRelationship": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ userId: z.string() }).parse(args ?? {});
    const [followingRows, requestRows, block] = await Promise.all([
      db
        .select({ id: follows.id })
        .from(follows)
        .where(and(eq(follows.followerId, user.id), eq(follows.followeeId, parsed.userId)))
        .limit(1),
      db
        .select({ id: followRequests.id })
        .from(followRequests)
        .where(
          and(eq(followRequests.requesterId, user.id), eq(followRequests.targetId, parsed.userId)),
        )
        .limit(1),
      getBlockStatus(user.id, parsed.userId),
    ]);
    return {
      isFollowing: followingRows.length > 0,
      hasPendingRequest: requestRows.length > 0,
      blockedByViewer: block.blockedByViewer,
    };
  },
  "followRequests:listIncoming": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const { offset, numItems } = parsePaginationWindow(args);
    const rows = await db
      .select()
      .from(followRequests)
      .where(eq(followRequests.targetId, user.id))
      .orderBy(desc(followRequests.createdAt))
      .limit(numItems + 1)
      .offset(offset);
    const pageEdges = rows.slice(0, numItems);
    const requesterRows =
      pageEdges.length > 0
        ? await getUsersByIdsChunked(pageEdges.map((row) => row.requesterId))
        : [];
    const requesterById = new Map(requesterRows.map((row) => [row.id, row] as const));
    const orderedRequesters = pageEdges
      .map((edge) => requesterById.get(edge.requesterId))
      .filter((row): row is typeof users.$inferSelect => Boolean(row));
    const previews = await buildPersonPreviews(user.id, orderedRequesters);
    const previewByUserId = new Map(previews.map((preview) => [preview.user._id, preview]));
    const page = pageEdges.flatMap((edge) => {
      const preview = previewByUserId.get(edge.requesterId);
      return preview ? [{ ...preview, requestedAt: edge.createdAt }] : [];
    });
    return {
      page,
      continueCursor: String(offset + pageEdges.length),
      isDone: rows.length <= numItems,
    };
  },
  "followRequests:getIncomingCount": async ({ req }) => {
    const user = await getOptionalAuthUser(req);
    if (!user) return 0;
    const rows = await db
      .select({ value: count() })
      .from(followRequests)
      .where(eq(followRequests.targetId, user.id));
    return Number(rows[0]?.value ?? 0);
  },
  "blocks:list": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const { offset, numItems } = parsePaginationWindow(args);
    const rows = await db
      .select()
      .from(blocks)
      .where(eq(blocks.blockerId, user.id))
      .orderBy(desc(blocks.createdAt))
      .limit(numItems + 1)
      .offset(offset);
    const pageEdges = rows.slice(0, numItems);
    const blockedRows =
      pageEdges.length > 0
        ? await getUsersByIdsChunked(pageEdges.map((row) => row.blockedId))
        : [];
    const blockedById = new Map(blockedRows.map((row) => [row.id, row] as const));
    const page = pageEdges.flatMap((edge) => {
      const blocked = blockedById.get(edge.blockedId);
      if (!blocked) {
        return [];
      }
      return [
        {
          user: toClientUser(blocked),
          avatarUrl: blocked.avatarUrl ?? blocked.image ?? null,
          blockedAt: edge.createdAt,
        },
      ];
    });
    return {
      page,
      continueCursor: String(offset + pageEdges.length),
      isDone: rows.length <= numItems,
    };
  },
  "follows:listFollowersDetailed": async ({ args, req }) => {
    const parsed = z.object({ userId: z.string() }).passthrough().parse(args ?? {});
    const viewer = await getOptionalAuthUser(req);
    if (!(await getVisibleProfileAudience(viewer?.id ?? null, parsed.userId))) {
      return EMPTY_PAGE;
    }
    return await listFollowsPage({
      args,
      column: "followeeId",
      userId: parsed.userId,
      viewerId: viewer?.id ?? parsed.userId,
    });
  },
  "follows:listFollowingDetailed": async ({ args, req }) => {
    const parsed = z.object({ userId: z.string() }).passthrough().parse(args ?? {});
    const viewer = await getOptionalAuthUser(req);
    if (!(await getVisibleProfileAudience(viewer?.id ?? null, parsed.userId))) {
      return EMPTY_PAGE;
    }
    return await listFollowsPage({
      args,
      column: "followerId",
      userId: parsed.userId,
      viewerId: viewer?.id ?? parsed.userId,
    });
  },
  "follows:listMutualFollowers": async ({ args, req }) => {
    const parsed = z.object({ userId: z.string() }).passthrough().parse(args ?? {});
    const viewer = await getOptionalAuthUser(req);
    // Mutuals only exist relative to a signed-in viewer looking at someone
    // else's profile.
    if (!viewer || viewer.id === parsed.userId) {
      return EMPTY_PAGE;
    }
    // Unlike followers/following, this list only reveals the viewer's own
    // follow graph, so it stays visible on private profiles — matching the
    // mutualPreview the profile header already shows. Someone who blocked
    // the viewer doesn't exist for them.
    const targetRows = await db.select({ id: users.id }).from(users).where(eq(users.id, parsed.userId)).limit(1);
    if (!targetRows[0]) {
      return EMPTY_PAGE;
    }
    const block = await getBlockStatus(viewer.id, parsed.userId);
    if (block.hasBlockedViewer) {
      return EMPTY_PAGE;
    }
    const { offset, numItems } = parsePaginationWindow(args);
    const viewerFollows = alias(follows, "viewer_follows");
    const rows = await db
      .select({ otherId: follows.followerId, createdAt: follows.createdAt })
      .from(follows)
      .innerJoin(
        viewerFollows,
        and(
          eq(viewerFollows.followeeId, follows.followerId),
          eq(viewerFollows.followerId, viewer.id),
        ),
      )
      .where(eq(follows.followeeId, parsed.userId))
      .orderBy(desc(follows.createdAt))
      .limit(numItems + 1)
      .offset(offset);
    const pageEdges = rows.slice(0, numItems);
    const userRows =
      pageEdges.length > 0 ? await getUsersByIdsChunked(pageEdges.map((row) => row.otherId)) : [];
    const userById = new Map(userRows.map((row) => [row.id, row] as const));
    const orderedUsers = pageEdges
      .map((edge) => userById.get(edge.otherId))
      .filter((row): row is typeof users.$inferSelect => Boolean(row));
    const previews = await buildPersonPreviews(viewer.id, orderedUsers);
    return {
      page: previews,
      results: previews,
      continueCursor: String(offset + pageEdges.length),
      isDone: rows.length <= numItems,
    };
  },
  "likes:getForUserTarget": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = likeTargetArgs.parse(args ?? {});
    const rows = await db
      .select()
      .from(likes)
      .where(and(eq(likes.userId, user.id), eq(likes.targetType, parsed.targetType), eq(likes.targetId, parsed.targetId)))
      .limit(1);
    return Boolean(rows[0]);
  },
  "likes:listForTarget": async ({ args, req }) => {
    const parsed = likeTargetArgs.merge(optionalLimitArgs).parse(args ?? {});
    const viewer = await getOptionalAuthUser(req);
    const rows = await db
      .select()
      .from(likes)
      .where(and(eq(likes.targetType, parsed.targetType), eq(likes.targetId, parsed.targetId)))
      .orderBy(desc(likes.createdAt))
      .limit(Math.min(parsed.limit ?? 100, 200));
    const visible = await filterRowsByBlockedAuthors(viewer?.id ?? null, rows, (row) => row.userId);
    return visible.map(toDoc);
  },
  "comments:listForTarget": async ({ args, req }) => {
    const viewer = await getOptionalAuthUser(req);
    const parsed = targetArgs.passthrough().parse(args ?? {});
    const allRows = await db
      .select()
      .from(comments)
      .where(and(eq(comments.targetType, parsed.targetType), eq(comments.targetId, parsed.targetId)))
      .orderBy(asc(comments.createdAt));
    const rows = await filterRowsByBlockedAuthors(viewer?.id ?? null, allRows, (row) => row.authorId);
    const authorRows = rows.length
      ? await db.select().from(users).where(inArray(users.id, rows.map((row) => row.authorId)))
      : [];
    const authors = new Map(authorRows.map((user) => [user.id, toClientUser(user)]));

    const likeCounts = new Map<string, number>();
    const viewerLikedIds = new Set<string>();
    await Promise.all(
      chunkForSqlParams(rows.map((row) => row.id), 1).flatMap((chunk) => [
        db
          .select({ targetId: likes.targetId, value: count() })
          .from(likes)
          .where(and(eq(likes.targetType, "comment"), inArray(likes.targetId, chunk)))
          .groupBy(likes.targetId)
          .then((countRows) => {
            for (const row of countRows) {
              likeCounts.set(row.targetId, row.value);
            }
          }),
        ...(viewer
          ? [
              db
                .select({ targetId: likes.targetId })
                .from(likes)
                .where(
                  and(
                    eq(likes.userId, viewer.id),
                    eq(likes.targetType, "comment"),
                    inArray(likes.targetId, chunk),
                  ),
                )
                .then((likedRows) => {
                  for (const row of likedRows) {
                    viewerLikedIds.add(row.targetId);
                  }
                }),
            ]
          : []),
      ]),
    );

    type ThreadEntry = { comment: any; author: unknown; replies: ThreadEntry[] };
    const entryById = new Map<string, ThreadEntry>(
      rows.map((row) => [
        row.id,
        {
          comment: {
            ...toDoc(row),
            likeCount: likeCounts.get(row.id) ?? 0,
            viewerLiked: viewerLikedIds.has(row.id),
          },
          author: authors.get(row.authorId) ?? null,
          replies: [],
        },
      ]),
    );
    // Reddit-style "top": most-liked first at every level, ties in posting
    // order. Replies whose parent is hidden (blocked author) drop with it.
    const topLevel: ThreadEntry[] = [];
    for (const row of rows) {
      const entry = entryById.get(row.id)!;
      if (row.parentId) {
        entryById.get(row.parentId)?.replies.push(entry);
      } else {
        topLevel.push(entry);
      }
    }
    const byLikesThenOldest = (a: ThreadEntry, b: ThreadEntry) =>
      b.comment.likeCount - a.comment.likeCount || a.comment.createdAt - b.comment.createdAt;
    const sortThread = (entries: ThreadEntry[]) => {
      entries.sort(byLikesThenOldest);
      for (const entry of entries) {
        sortThread(entry.replies);
      }
    };
    sortThread(topLevel);
    // Pagination is by top-level comment; each entry carries its full subtree.
    return pageRows(topLevel, args);
  },
  "shows:get": async ({ args }) => {
    const showId = z.object({ showId: z.string() }).parse(args ?? {}).showId;
    return await showDocWithCachedArtwork(showId);
  },
  "shows:search": async ({ args }) => {
    const parsed = searchTextArgs.parse(args ?? {});
    if (parsed.text.trim().length < 2) {
      return [];
    }
    const limit = Math.min(parsed.limit ?? 20, 50);
    const ftsRows = await searchShowsLocal(parsed.text, limit).catch(() => []);
    if (ftsRows.length > 0) {
      return ftsRows.map(showToDoc);
    }
    // FTS prefix-matches word starts only; the substring scan still catches
    // mid-word fragments and covers environments without the FTS table.
    const rows = await db
      .select()
      .from(shows)
      .where(or(ilike(shows.title, `%${parsed.text}%`), ilike(shows.searchText, `%${parsed.text}%`)))
      .limit(limit);
    return rows.map(showToDoc);
  },
  "watchStates:getCounts": async ({ req }) => {
    const user = await requireAuthUser(req);
    const libraryCounts = await getUserLibraryCounts(user.id);
    return {
      watchlist: libraryCounts.watchlist,
      watching: libraryCounts.watching,
      caughtUp: libraryCounts.caughtUp,
      finished: libraryCounts.finished,
      paused: libraryCounts.paused,
      completed: libraryCounts.completed,
      dropped: libraryCounts.dropped,
      total: libraryCounts.total,
    };
  },
  "watchStates:getForShow": async ({ args, req }) => {
    const userId = await requireAuthUserId(req);
    const showId = z.object({ showId: z.string() }).parse(args ?? {}).showId;
    const rows = await db
      .select()
      .from(watchStates)
      .where(and(eq(watchStates.userId, userId), eq(watchStates.showId, showId)))
      .limit(1);
    if (!rows[0]) {
      return null;
    }
    // One show: reconciling is a single small batch, and it keeps the show
    // page's status in step with what the continue rail derives. (Its
    // deferred write-back only corrects this user's own row.)
    const { rows: reconciled } = await readReconciledWatchStatuses(userId, rows);
    return toDoc(reconciled[0]);
  },
  "watchStates:listForUser": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ status: z.string().optional() }).parse(args ?? {});
    const rows = await db
      .select()
      .from(watchStates)
      .where(parsed.status ? and(eq(watchStates.userId, user.id), inArray(watchStates.status, watchStatusFilterValues(parsed.status) as any)) : eq(watchStates.userId, user.id))
      .orderBy(desc(watchStates.updatedAt));
    return rows.map(toDoc);
  },
  "watchStates:listForUserDetailed": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    return await detailedWatchStates(user.id, args);
  },
  "watchStates:listPublicWatchlistDetailed": async ({ args, req }) => {
    const parsed = z.object({ userId: z.string() }).passthrough().parse(args ?? {});
    const viewer = await getOptionalAuthUser(req);
    const visible = await getVisibleProfileAudience(viewer?.id ?? null, parsed.userId);
    if (
      !visible ||
      !canViewProfileSection(getProfileVisibility(visible.profileUser).watchlist, {
        isOwnProfile: visible.audience.isSelf,
        viewerFollowsProfile: visible.audience.viewerFollowsProfile,
      })
    ) {
      return EMPTY_PAGE;
    }
    return await detailedWatchStates(parsed.userId, { ...args, status: "watchlist" }, true);
  },
  "watchLogs:listActivityForUser": async ({ args, req }) => {
    const userId = await requireAuthUserId(req);
    const parsed = z.object({ userId: z.string() }).passthrough().parse(args ?? {});
    if (parsed.userId !== userId) {
      throw new ApiError(403, "forbidden", "You can only view your own log activity");
    }
    return await buildWatchLogActivity(userId, args);
  },
  // Every logged viewing of one show for the signed-in user, newest first.
  // The show screen derives watch-count badges and per-episode viewing
  // history from this; capped generously since even heavy rewatchers stay
  // in the hundreds per show.
  "watchLogs:listForShow": async ({ args, req }) => {
    const userId = await requireAuthUserId(req);
    const parsed = z.object({ showId: z.string() }).parse(args ?? {});
    const rows = await db
      .select()
      .from(watchLogs)
      .where(and(eq(watchLogs.userId, userId), eq(watchLogs.showId, parsed.showId)))
      .orderBy(desc(watchLogs.watchedAt))
      .limit(1000);
    return rows.map(toDoc);
  },
  "watchStats:getInsights": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({ utcOffsetMinutes: z.number().int().min(-840).max(840).optional() })
      .parse(args ?? {});
    const insights = await getWatchInsightsForUser(user.id, parsed.utcOffsetMinutes ?? 0);
    // Deep all-time breakdowns are Pro; year-to-date and pace stay free.
    return userHasPro(user) ? insights : redactAllTimeInsights(insights);
  },
  "episodeProgress:getProgressForShow": async ({ args, req }) => {
    const userId = await requireAuthUserId(req);
    const showId = z.object({ showId: z.string() }).parse(args ?? {}).showId;
    const rows = await db
      .select()
      .from(episodeProgress)
      .where(and(eq(episodeProgress.userId, userId), eq(episodeProgress.showId, showId)));
    return rows.map(toDoc);
  },
  "episodeProgress:getUpNext": async ({ args, req }) => {
    // Read-only apart from best-effort status/season-cache write-backs.
    const userId = await requireAuthUserId(req);
    const parsedArgs = z
      .object({ utcOffsetMinutes: z.number().int().min(-840).max(840).optional() })
      .parse(args ?? {});
    const { candidates, now, enrichmentContext } = await loadContinueCandidates(
      userId,
      parsedArgs.utcOffsetMinutes ?? null,
      { includePausedDropped: false },
    );

    // The rail is ready cards plus what returns soon. Finished shows are
    // done-done (they re-enter only when reconciliation sees a revival, which
    // flips them back above) and caught-up shows have nothing to show.
    // Undated "coming soon" entries ride through enrichment because the
    // season cache may reveal their episode has in fact aired.
    const entries = candidates.filter(
      (candidate) =>
        candidate.status !== "finished" &&
        !candidate.isCaughtUp &&
        (isContinueRailEligible(candidate, now) ||
          getContinueWatchingOrderTier(candidate, now) ===
            CONTINUE_WATCHING_TIER_UPCOMING_UNDATED),
    );
    // Rank before slicing so shows with a watchable episode always claim the
    // slots; a few extra ride along so an undated entry that turns out to be
    // ready can still make the cut.
    const rankedEntries = rankContinueWatchingItems(entries, now).slice(
      0,
      CONTINUE_RAIL_LIMIT + 5,
    );

    await enrichUpNextEntriesWithSeasonMetadata(rankedEntries, enrichmentContext);

    // Enrichment settles air status (a weekly show's next episode may turn
    // out to air next Tuesday), so eligibility and order are final only now.
    return rankContinueWatchingItems(
      rankedEntries.filter(
        (candidate) => !candidate.isCaughtUp && isContinueRailEligible(candidate, now),
      ),
      now,
    )
      .slice(0, CONTINUE_RAIL_LIMIT)
      .map(stripContinueCandidate);
  },
  "episodeProgress:getContinue": async ({ args, req }) => {
    // Read-only apart from best-effort status/season-cache write-backs.
    const userId = await requireAuthUserId(req);
    const parsedArgs = z
      .object({ utcOffsetMinutes: z.number().int().min(-840).max(840).optional() })
      .parse(args ?? {});
    const { candidates, now, enrichmentContext } = await loadContinueCandidates(
      userId,
      parsedArgs.utcOffsetMinutes ?? null,
      { includePausedDropped: true },
    );

    const active = candidates.filter((candidate) => isWatchTierStatus(candidate.status));
    // Ready cards get next-episode metadata (and, crucially, air dates — the
    // "new episode" vs "old backlog" split keys off them). Bounded: the
    // sectioned page reads the top of each bucket, not every tracked row.
    const readyForEnrichment = rankContinueWatchingItems(
      active.filter(
        (candidate) => candidate.status === "watching" && !candidate.isCaughtUp,
      ),
      now,
    ).slice(0, MAX_CONTINUE_PAGE_ENRICHMENT);
    await enrichUpNextEntriesWithSeasonMetadata(readyForEnrichment, enrichmentContext);

    const isUpcomingNow = (candidate: ContinueCandidate) =>
      candidate.isUpcoming ||
      (typeof candidate.nextAirDate === "number" && candidate.nextAirDate > now) ||
      isContinueWatchingFutureRelease(candidate, now);
    // "New episode": the next unwatched episode dropped within the window —
    // the user was (near) caught up when it aired. An old backlog keeps an
    // old air date and stays in resume.
    const NEW_EPISODE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
    const isNewEpisode = (candidate: ContinueCandidate) => {
      if (candidate.nextEpisodeReleasedToday) return true;
      const airTs =
        candidate.nextEpisodeAirDateTs ??
        (typeof candidate.nextReleaseDate === "number" &&
        candidate.nextReleaseDate <= now
          ? candidate.nextReleaseDate
          : null);
      return airTs !== null && airTs <= now && now - airTs <= NEW_EPISODE_WINDOW_MS;
    };

    const ready = active.filter(
      (candidate) =>
        candidate.status === "watching" &&
        !candidate.isCaughtUp &&
        !isUpcomingNow(candidate),
    );
    const newEpisodes = rankContinueWatchingItems(ready.filter(isNewEpisode), now).slice(0, 20);
    const resume = rankContinueWatchingItems(
      ready.filter((candidate) => !isNewEpisode(candidate)),
      now,
    ).slice(0, 30);

    // Returning: caught-up shows waiting on new episodes, plus not-yet-started
    // shows whose premiere is scheduled. Dated entries lead, soonest first.
    const readySet = new Set(ready);
    const returningPool = active.filter(
      (candidate) =>
        !readySet.has(candidate) &&
        (candidate.status === "caught_up" ||
          (candidate.status === "watching" && isUpcomingNow(candidate))),
    );
    const returningDated = returningPool
      .filter((candidate) => typeof candidate.nextAirDate === "number")
      .sort((left, right) => (left.nextAirDate ?? 0) - (right.nextAirDate ?? 0));
    const returningUndated = returningPool
      .filter((candidate) => typeof candidate.nextAirDate !== "number")
      .sort(
        (left, right) =>
          (right.lastWatchedAt ?? right.stateUpdatedAt) -
          (left.lastWatchedAt ?? left.stateUpdatedAt),
      );
    const returning = [...returningDated, ...returningUndated].slice(0, 30);

    // Gaps: episodes skipped behind the frontier, on any active-tier show.
    // Paused and dropped shows don't nag.
    const gaps = active
      .filter((candidate) => candidate.gapCount > 0)
      .sort(
        (left, right) =>
          (right.lastWatchedAt ?? right.stateUpdatedAt) -
          (left.lastWatchedAt ?? left.stateUpdatedAt),
      )
      .slice(0, 20);

    const byStateRecency = (status: WatchStatus) =>
      candidates
        .filter((candidate) => candidate.status === status)
        .sort((left, right) => right.stateUpdatedAt - left.stateUpdatedAt)
        .slice(0, 25);

    return {
      resume: resume.map(stripContinueCandidate),
      newEpisodes: newEpisodes.map(stripContinueCandidate),
      returning: returning.map(stripContinueCandidate),
      gaps: gaps.map(stripContinueCandidate),
      paused: byStateRecency("paused").map(stripContinueCandidate),
      dropped: byStateRecency("dropped").map(stripContinueCandidate),
      generatedAt: now,
    };
  },
  "reviews:getDetailed": async ({ args, req }) => {
    const viewer = await getOptionalAuthUser(req);
    const reviewId = z.object({ reviewId: z.string() }).parse(args ?? {}).reviewId;
    const rows = await db.select().from(reviews).where(eq(reviews.id, reviewId)).limit(1);
    return rows[0] ? (await buildReviewDetails(rows, viewer?.id))[0] : null;
  },
  "reviews:listForShowDetailed": async ({ args, req }) => {
    const viewerId = await getOptionalAuthUserId(req);
    const parsed = z.object({ showId: z.string() }).passthrough().parse(args ?? {});
    // Blocked authors drop out before paging; the viewer's block set loads
    // alongside the reviews read, and details are built for the page only.
    const blockedIdsPromise = getViewerBlockedIdSet(viewerId, req);
    const visibleRows = await readPageWindow(
      args,
      (limit) => {
        // Show-level reviews only: per-episode ratings live in the episode
        // sheet (listForEpisodeDetailed) and would flood this rail as
        // star-only rows.
        const query = db
          .select()
          .from(reviews)
          .where(and(eq(reviews.showId, parsed.showId), isNull(reviews.seasonNumber)))
          .orderBy(desc(reviews.createdAt));
        return limit === null ? query : query.limit(limit);
      },
      async (rows) => {
        const blockedIds = await blockedIdsPromise;
        return blockedIds.size === 0 ? rows : rows.filter((row) => !blockedIds.has(row.authorId));
      },
    );
    return await pageRowsBuilt(visibleRows, args, (page) =>
      buildReviewDetails(page, viewerId ?? undefined),
    );
  },
  "reviews:listForEpisodeDetailed": async ({ args, req }) => {
    const viewerId = await getOptionalAuthUserId(req);
    const parsed = z.object({ showId: z.string(), seasonNumber: z.number(), episodeNumber: z.number() }).passthrough().parse(args ?? {});
    const blockedIdsPromise = getViewerBlockedIdSet(viewerId, req);
    // People the viewer follows surface first, so the whole (per-episode,
    // small) set is read; whether the viewer follows each author rides on the
    // same query instead of a follow-up lookup.
    const [rows, blockedIds] = await Promise.all([
      db
        .select({
          review: reviews,
          viewerFollowsAuthor: viewerId
            ? sql<number>`exists(select 1 from ${follows} where ${follows.followerId} = ${viewerId} and ${follows.followeeId} = ${reviews.authorId})`
            : sql<number>`0`,
        })
        .from(reviews)
        .where(and(eq(reviews.showId, parsed.showId), eq(reviews.seasonNumber, parsed.seasonNumber), eq(reviews.episodeNumber, parsed.episodeNumber)))
        .orderBy(desc(reviews.createdAt)),
      blockedIdsPromise,
    ]);
    const visibleRows =
      blockedIds.size === 0 ? rows : rows.filter((row) => !blockedIds.has(row.review.authorId));
    // Each group keeps newest-first order from the query above (sort is
    // stable).
    const orderedRows =
      viewerId && visibleRows.length > 1
        ? [...visibleRows].sort(
            (left, right) =>
              Number(Number(right.viewerFollowsAuthor) === 1) -
              Number(Number(left.viewerFollowsAuthor) === 1),
          )
        : visibleRows;
    return await pageRowsBuilt(
      orderedRows.map((row) => row.review),
      args,
      (page) => buildReviewDetails(page, viewerId ?? undefined),
    );
  },
  "reviews:listForUserDetailed": async ({ args, req }) => {
    const viewerId = await getOptionalAuthUserId(req);
    const parsed = z.object({ userId: z.string() }).passthrough().parse(args ?? {});
    // The page read overlaps the audience gate; its rows are only used once
    // the gate passes. No row filter here, so the window is always exact.
    const [visible, rows] = await Promise.all([
      getVisibleProfileAudience(viewerId, parsed.userId),
      readPageWindow(args, (limit) => {
        const query = db
          .select()
          .from(reviews)
          .where(eq(reviews.authorId, parsed.userId))
          .orderBy(desc(reviews.createdAt));
        return limit === null ? query : query.limit(limit);
      }),
    ]);
    if (!visible) {
      return EMPTY_PAGE;
    }
    return await pageRowsBuilt(rows, args, (page) =>
      buildReviewDetails(page, viewerId ?? undefined),
    );
  },
  "reviews:getMyEpisodeRatings": async ({ args, req }) => {
    const userId = await requireAuthUserId(req);
    const showId = z.object({ showId: z.string() }).parse(args ?? {}).showId;
    const rows = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.authorId, userId), eq(reviews.showId, showId)));
    return rows.filter((row) => row.seasonNumber !== null && row.episodeNumber !== null).map(toDoc);
  },
  "reviews:getEpisodeStats": async ({ args }) => {
    const parsed = z.object({ showId: z.string(), seasonNumber: z.number(), episodeNumber: z.number() }).parse(args ?? {});
    const rows = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.showId, parsed.showId), eq(reviews.seasonNumber, parsed.seasonNumber), eq(reviews.episodeNumber, parsed.episodeNumber)));
    return buildRatingStats(rows.map((row) => row.rating));
  },
  "reviews:getShowStats": async ({ args }) => {
    const parsed = z.object({ showId: z.string() }).parse(args ?? {});
    // Show-level reviews only, matching listForShowDetailed — episode ratings
    // have their own per-episode stats.
    const rows = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.showId, parsed.showId), isNull(reviews.seasonNumber)));
    return buildRatingStats(rows.map((row) => row.rating));
  },
  "shows:getEpisodeFriendWatchers": async ({ args, req }) => {
    const viewer = await getOptionalAuthUser(req);
    if (!viewer) {
      return { watchers: [], totalCount: 0 };
    }
    const parsed = z
      .object({ showId: z.string(), seasonNumber: z.number(), episodeNumber: z.number() })
      .parse(args ?? {});
    // Follows are already a privacy-safe audience: private accounts approve
    // followers, and blocks sever the edge in both directions.
    const followRows = await db
      .select({ followeeId: follows.followeeId })
      .from(follows)
      .where(eq(follows.followerId, viewer.id));
    const followeeIds = followRows.map((row) => row.followeeId);
    if (followeeIds.length === 0) {
      return { watchers: [], totalCount: 0 };
    }
    const progressRows = (
      await Promise.all(
        chunkForSqlParams(followeeIds, 1, 80).map((chunk) =>
          db
            .select()
            .from(episodeProgress)
            .where(
              and(
                eq(episodeProgress.showId, parsed.showId),
                eq(episodeProgress.seasonNumber, parsed.seasonNumber),
                eq(episodeProgress.episodeNumber, parsed.episodeNumber),
                inArray(episodeProgress.userId, chunk),
              ),
            ),
        ),
      )
    ).flat();
    if (progressRows.length === 0) {
      return { watchers: [], totalCount: 0 };
    }
    progressRows.sort((left, right) => right.watchedAt - left.watchedAt);
    const visible = progressRows.slice(0, 12);
    const watcherIds = visible.map((row) => row.userId);
    const [watcherUsers, ratingRows] = await Promise.all([
      getUsersByIdsChunked(watcherIds),
      db
        .select()
        .from(reviews)
        .where(
          and(
            eq(reviews.showId, parsed.showId),
            eq(reviews.seasonNumber, parsed.seasonNumber),
            eq(reviews.episodeNumber, parsed.episodeNumber),
            inArray(reviews.authorId, watcherIds),
          ),
        ),
    ]);
    const userMap = new Map(watcherUsers.map((user) => [user.id, user] as const));
    const ratingMap = new Map(ratingRows.map((row) => [row.authorId, row.rating] as const));
    return {
      watchers: visible.flatMap((row) => {
        const user = userMap.get(row.userId);
        if (!user) return [];
        return [
          {
            user: toClientUser(user),
            avatarUrl: user.avatarUrl ?? user.image ?? null,
            watchedAt: row.watchedAt,
            rating: ratingMap.get(row.userId) ?? null,
          },
        ];
      }),
      totalCount: progressRows.length,
    };
  },
  "lists:get": async ({ args, req }) => {
    const listId = z.object({ listId: z.string() }).parse(args ?? {}).listId;
    const viewer = await getOptionalAuthUser(req);
    const list = await getViewableList(listId, viewer?.id ?? null);
    if (!list) {
      return null;
    }
    const [enriched] = await enrichListDocs([list], viewer?.id ?? null);
    return enriched ?? null;
  },
  "lists:listForUser": async ({ args, req }) => {
    const parsed = z.object({ userId: z.string().optional() }).passthrough().parse(args ?? {});
    const userId = parsed.userId;
    if (!userId) return pageRows([], args);
    const viewerId = await getOptionalAuthUserId(req);
    // Private lists never leave the owner's account.
    if (viewerId !== userId) {
      // The public-lists read overlaps the audience gate; its rows are only
      // used once the gate passes.
      const [visible, rows] = await Promise.all([
        getVisibleProfileAudience(viewerId, userId),
        db
          .select(listDocColumns)
          .from(lists)
          .where(and(eq(lists.ownerId, userId), eq(lists.isPublic, true)))
          .orderBy(desc(lists.updatedAt)),
      ]);
      if (!visible) {
        return EMPTY_PAGE;
      }
      return await pageRowsBuilt(rows, args, (page) => enrichListDocs(page, viewerId));
    }
    const rows = await db
      .select(listDocColumns)
      .from(lists)
      .where(eq(lists.ownerId, userId))
      .orderBy(desc(lists.updatedAt));
    return await pageRowsBuilt(rows, args, (page) => enrichListDocs(page, viewerId));
  },
  "lists:listPublicForUser": async ({ args, req }) => {
    const parsed = z.object({ userId: z.string() }).passthrough().parse(args ?? {});
    const viewer = await getOptionalAuthUser(req);
    if (!(await getVisibleProfileAudience(viewer?.id ?? null, parsed.userId))) {
      return EMPTY_PAGE;
    }
    const rows = await db.select().from(lists).where(and(eq(lists.ownerId, parsed.userId), eq(lists.isPublic, true))).orderBy(desc(lists.updatedAt));
    return pageRows(await enrichListDocs(rows, viewer?.id ?? null), args);
  },
  "lists:listFollowedByUser": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const followRows = await db
      .select()
      .from(listFollows)
      .where(eq(listFollows.userId, user.id))
      .orderBy(desc(listFollows.createdAt));
    if (followRows.length === 0) {
      return pageRows([], args);
    }
    const listRows = await queryInChunks(
      followRows.map((row) => row.listId),
      (chunk) => db.select().from(lists).where(inArray(lists.id, chunk)),
    );
    const listsById = new Map(listRows.map((list) => [list.id, list]));
    // Follows survive a list going private or a block appearing; hide those
    // rows here instead of surfacing content the viewer may no longer see.
    const blockedOwnerIds = await getBlockedEitherWayIdSet(
      user.id,
      listRows.map((list) => list.ownerId),
    );
    const visible = followRows
      .map((row) => listsById.get(row.listId))
      .filter((list): list is typeof lists.$inferSelect => Boolean(list))
      .filter((list) => list.isPublic && !blockedOwnerIds.has(list.ownerId));
    return pageRows(await enrichListDocs(visible, user.id), args);
  },
  "listItems:listDetailed": async ({ args, req }) => {
    const parsed = z.object({ listId: z.string() }).passthrough().parse(args ?? {});
    const viewer = await getOptionalAuthUser(req);
    // Same gate as lists:get so private list contents stay private.
    if (!(await getViewableList(parsed.listId, viewer?.id ?? null))) {
      return [];
    }
    const rows = await db.select().from(listItems).where(eq(listItems.listId, parsed.listId)).orderBy(asc(listItems.position));
    const showRows = await getShowRowsByIdsChunked(rows.map((row) => row.showId));
    const showMap = new Map(showRows.map((show) => [show.id, showToDoc(show)]));
    return rows.map((row) => ({ ...toDoc(row), show: showMap.get(row.showId) ?? null }));
  },
  "listItems:getShowMembership": async ({ args, req }) => {
    const userId = await requireAuthUserId(req);
    const showId = z.object({ showId: z.string() }).parse(args ?? {}).showId;
    // Ids of the viewer's own lists holding the show, in one join (callers
    // treat the result as a set).
    const rows = await db
      .select({ listId: listItems.listId })
      .from(listItems)
      .innerJoin(lists, eq(lists.id, listItems.listId))
      .where(and(eq(lists.ownerId, userId), eq(listItems.showId, showId)));
    return rows.map((row) => row.listId);
  },
  "feed:listForUser": async ({ args, req }) => {
    const userId = await requireAuthUserId(req);
    return await buildFeed(userId, args, req);
  },
  "trending:shows": async ({ args }) => {
    const parsed = z
      .object({
        limit: z.number().int().positive().optional(),
        windowHours: z.number().positive().max(24 * 366).optional(),
      })
      .parse(args ?? {});
    const limit = Math.min(parsed.limit ?? 10, 50);
    const now = Date.now();
    const windowMs = Math.max(1, Math.min(parsed.windowHours ?? 96, 24 * 14)) * 3_600_000;
    const since = now - windowMs;
    const recent = now - windowMs / 4;
    const [recentReviews, recentLogs, recentStates] = await Promise.all([
      db
        .select({
          showId: reviews.showId, total: count(),
          viewers: sql<number>`count(distinct ${reviews.authorId})`,
          recent: sql<number>`count(distinct case when ${reviews.createdAt} >= ${recent} then ${reviews.authorId} end)`,
        })
        .from(reviews)
        .where(and(
          gte(reviews.createdAt, since), sql`${reviews.createdAt} <= ${now}`,
        ))
        .groupBy(reviews.showId),
      db
        .select({
          showId: watchLogs.showId, total: count(),
          viewers: sql<number>`count(distinct ${watchLogs.userId})`,
          recent: sql<number>`count(distinct case when ${watchLogs.watchedAt} >= ${recent} then ${watchLogs.userId} end)`,
        })
        .from(watchLogs)
        .where(and(
          gte(watchLogs.watchedAt, since), sql`${watchLogs.watchedAt} <= ${now}`,
        ))
        .groupBy(watchLogs.showId),
      db
        .select({
          showId: watchStates.showId, total: count(),
          viewers: sql<number>`count(distinct ${watchStates.userId})`,
          recent: sql<number>`count(distinct case when ${watchStates.updatedAt} >= ${recent} then ${watchStates.userId} end)`,
        })
        .from(watchStates)
        .where(and(
          gte(watchStates.updatedAt, since), sql`${watchStates.updatedAt} <= ${now}`,
          sql`${watchStates.status} not in ('dropped', 'paused')`,
        ))
        .groupBy(watchStates.showId),
    ]);

    const scores = new Map<
      string,
      { score: number; reviewCount: number; logCount: number; statusCount: number }
    >();
    const addScore = (
      showId: string,
      row: { total: number; viewers: number; recent: number },
      weight: number,
      field: "reviewCount" | "logCount" | "statusCount",
    ) => {
      // Each viewer gets one vote per channel. Weight the newest quarter
      // of the window more heavily, with diminishing returns as reach grows.
      const reach = Math.log1p(row.viewers) + 1.6 * Math.log1p(row.recent);
      const current = scores.get(showId) ?? {
        score: 0,
        reviewCount: 0,
        logCount: 0,
        statusCount: 0,
      };
      current.score += reach * weight;
      current[field] += row.total;
      scores.set(showId, current);
    };

    recentReviews.forEach((row) => addScore(row.showId, row, 3.5, "reviewCount"));
    recentLogs.forEach((row) => addScore(row.showId, row, 2, "logCount"));
    recentStates.forEach((row) => addScore(row.showId, row, 1.25, "statusCount"));

    const rankedIds = Array.from(scores.entries())
      .sort(([a, left], [b, right]) => right.score - left.score || a.localeCompare(b))
      .map(([showId]) => showId);
    const showMap = await getShowsWithCachedArtworkById(rankedIds.slice(0, limit * 2));
    const ranked = rankedIds
      .map((showId) => ({ showId, signal: scores.get(showId)! }))
      .filter(({ showId }) => showMap.has(showId))
      .slice(0, limit);

    if (ranked.length < limit) {
      const fallbackRows = await db
        .select()
        .from(shows)
        .orderBy(desc(shows.tmdbPopularity), desc(shows.tmdbVoteCount), desc(shows.updatedAt))
        .limit(limit * 6);
      const existing = new Set(ranked.map((item) => item.showId));
      const fallbackRanked = rankHomeShows(
        fallbackRows
          .filter((show) => !existing.has(show.id))
          .map(showToDoc)
          .filter(Boolean),
        { diversityStrength: 0.18, limit: limit - ranked.length },
      );
      const fallbackRowsById = new Map(fallbackRows.map((show) => [show.id, show]));
      const fallbackArtworkDocs = await attachCachedArtworkToShowRows(
        fallbackRanked.map((show) => fallbackRowsById.get(show._id)),
      );
      const fallbackDocs = fallbackRanked.map((show, index) => ({
        showId: show._id,
        signal: {
          score: show.homeScore,
          reviewCount: 0,
          logCount: 0,
          statusCount: 0,
        },
        show: fallbackArtworkDocs[index],
      }));
      // Home is the only consumer: ship the slim rail projection.
      return projectHomeRailRankedItems([
        ...ranked.map(({ showId, signal }, index) => ({
          rank: index + 1,
          score: signal.score,
          reviewCount: signal.reviewCount,
          logCount: signal.logCount,
          statusCount: signal.statusCount,
          show: showMap.get(showId),
        })),
        ...fallbackDocs.map((item, index) => ({
          rank: ranked.length + index + 1,
          score: item.signal.score,
          reviewCount: item.signal.reviewCount,
          logCount: item.signal.logCount,
          statusCount: item.signal.statusCount,
          show: item.show,
        })),
      ]);
    }

    return projectHomeRailRankedItems(
      ranked.map(({ showId, signal }, index) => ({
        rank: index + 1,
        score: signal.score,
        reviewCount: signal.reviewCount,
        logCount: signal.logCount,
        statusCount: signal.statusCount,
        show: showMap.get(showId),
      })),
    );
  },
  "trending:mostReviewed": async ({ args }) => {
    const parsed = optionalLimitArgs.parse(args ?? {});
    const counts = await db.select({ showId: reviews.showId, total: count() }).from(reviews).groupBy(reviews.showId).orderBy(desc(count())).limit(Math.min(parsed.limit ?? 10, 50));
    const showMap = await getShowsWithCachedArtworkById(counts.map((row) => row.showId));
    return counts
      .map((row, index) => ({
        rank: index + 1,
        reviewCount: Number(row.total ?? 0),
        show: showMap.get(row.showId) ?? null,
      }))
      .filter((item) => item.show);
  },
  "embeddings:getViewerTastePreferences": async ({ req }) => {
    const user = await requireAuthUser(req);
    const rows = await db.select().from(userTastePreferences).where(eq(userTastePreferences.userId, user.id)).limit(1);
    return rows[0] ? toDoc(rows[0]) : { favoriteShowIds: [], favoriteThemes: [] };
  },
  "embeddings:getShowFacets": async ({ args }) => {
    const parsed = z.object({ showId: z.string() }).parse(args ?? {});
    return await getShowFacets(parsed.showId);
  },
  // Ask Plotlist quota pill: peek without consuming.
  "embeddings:getAskStatus": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await getAskStatus(user);
  },
  // Catch-up brief quota pill: peek without consuming.
  "catchup:getStatus": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await getCatchupStatus(user);
  },
  // Blend quota pill: peek without consuming.
  "blends:getStatus": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await getBlendStatus(user);
  },
  "releaseCalendar:getHomePreview": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ today: z.string().optional() }).parse(args ?? {});
    const [states, tasteRows] = await Promise.all([
      db.select({ showId: watchStates.showId, status: watchStates.status }).from(watchStates).where(eq(watchStates.userId, user.id)),
      db
        .select({ favoriteShowIds: userTastePreferences.favoriteShowIds })
        .from(userTastePreferences)
        .where(eq(userTastePreferences.userId, user.id))
        .limit(1),
    ]);
    const favoriteShowIds = mergeUniqueShowIds(user.favoriteShowIds, tasteRows[0]?.favoriteShowIds);
    const favorites = new Set(favoriteShowIds);
    const homePriority = new Map<string, number>(favoriteShowIds.map((id) => [id, 2]));
    for (const { showId, status } of states) {
      const active = status === "caught_up" ? 4 : status === "watching" ? 3 : 0;
      homePriority.set(showId, active + (favorites.has(showId) ? 2 : 0));
    }
    const showIds = getReleaseCalendarShowIds({ states, favoriteShowIds })
      .sort((a, b) => (homePriority.get(b) ?? 0) - (homePriority.get(a) ?? 0))
      .slice(0, RELEASE_CALENDAR_MAX_ITEMS);
    if (!showIds.length) {
      return {
        tonightGroups: [],
        upcomingGroups: [],
        totalTonight: 0,
        totalUpcoming: 0,
        staleShowIds: [],
        selectedProviders: [],
        providerOptions: RELEASE_CALENDAR_PROVIDER_OPTIONS,
      };
    }
    const today = parsed.today && isDateOnlyString(parsed.today)
      ? parsed.today
      : getLocalDateString();
    const { sources, staleShowIds } = await loadCalendarSources(showIds, today, RELEASE_CALENDAR_MAX_ITEMS);
    const tonightData = buildReleaseCalendarData({
      shows: sources, today, view: "tonight", limit: 8, homePriority,
    });
    // Reserve space for future dates even when a box set drops tonight.
    const upcomingData = buildReleaseCalendarData({
      shows: sources, today, view: "upcoming", limit: tonightData.totalItems + 8, homePriority,
    });
    return {
      tonightGroups: tonightData.groups,
      upcomingGroups: upcomingData.groups.map((group) =>
        group.airDate === today ? { ...group, items: group.items.slice(0, 8) } : group,
      ),
      totalTonight: tonightData.totalItems,
      totalUpcoming: upcomingData.totalItems,
      staleShowIds,
      selectedProviders: [],
      providerOptions: RELEASE_CALENDAR_PROVIDER_OPTIONS,
    };
  },
  "releaseCalendar:listForMe": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        today: z.string().optional(),
        view: z.string().optional(),
        limit: z.number().int().positive().optional(),
        cursor: z.string().nullable().optional(),
        selectedProviders: z.array(z.string()).optional(),
      })
      .parse(args ?? {});
    const [states, tasteRows] = await Promise.all([
      db.select({ showId: watchStates.showId, status: watchStates.status }).from(watchStates).where(eq(watchStates.userId, user.id)),
      db
        .select({ favoriteShowIds: userTastePreferences.favoriteShowIds })
        .from(userTastePreferences)
        .where(eq(userTastePreferences.userId, user.id))
        .limit(1),
    ]);
    const showIds = getReleaseCalendarShowIds({
      states,
      favoriteShowIds: mergeUniqueShowIds(
        user.favoriteShowIds,
        tasteRows[0]?.favoriteShowIds,
      ),
    }).slice(0, RELEASE_CALENDAR_MAX_ITEMS);
    const empty = {
      groups: [],
      providerOptions: RELEASE_CALENDAR_PROVIDER_OPTIONS,
      selectedProviders: [],
      totalItems: 0,
      staleShowIds: [],
      continueCursor: "0",
      isDone: true,
    };
    if (!showIds.length) return empty;
    const today = parsed.today && isDateOnlyString(parsed.today)
      ? parsed.today
      : getLocalDateString();
    const { sources } = await loadCalendarSources(showIds, today, RELEASE_CALENDAR_MAX_ITEMS * 4);
    const data = buildReleaseCalendarData({
      shows: sources,
      today,
      view: parsed.view ?? "upcoming",
      limit: parsed.limit ?? RELEASE_CALENDAR_MAX_ITEMS,
      cursor: parsed.cursor,
      selectedProviders: parsed.selectedProviders,
    });
    return {
      ...empty,
      ...data,
    };
  },
  "reports:listOpen": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    if (!user.isAdmin) throw new ApiError(403, "forbidden", "Admin access required");
    const rows = await db.select().from(reports).where(eq(reports.status, "open")).orderBy(desc(reports.createdAt));
    return pageRows(rows.map(toDoc), args);
  },
  "storage:getUrl": async ({ args }) => {
    const parsed = getStorageUrlArgs.parse(args ?? {});
    return parsed.storageId.startsWith("http://") || parsed.storageId.startsWith("https://")
      ? parsed.storageId
      : null;
  },
  "notifications:list": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = paginationArgs.parse(args ?? {});
    const filter = notificationListFilterArgs.parse(args ?? {}).filter;
    const start = Number(parsed.paginationOpts?.cursor ?? 0) || 0;
    const numItems = Math.min(parsed.paginationOpts?.numItems ?? 20, 50);
    const filterTypes = filter ? NOTIFICATION_FILTER_TYPES[filter] : null;
    const rows = await db
      .select()
      .from(notifications)
      .where(
        filterTypes
          ? and(eq(notifications.userId, user.id), inArray(notifications.type, [...filterTypes]))
          : eq(notifications.userId, user.id),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(numItems)
      .offset(start);

    const actorIds = Array.from(
      new Set(rows.map((row) => row.actorId).filter((id): id is string => Boolean(id))),
    );
    const showIds = Array.from(
      new Set(rows.map((row) => row.showId).filter((id): id is string => Boolean(id))),
    );
    // Follow state powers the inline follow-back button on actor rows.
    const [actorRows, showRows, viewerFollowRows, viewerRequestRows] = await Promise.all([
      actorIds.length > 0 ? db.select().from(users).where(inArray(users.id, actorIds)) : [],
      showIds.length > 0 ? db.select().from(shows).where(inArray(shows.id, showIds)) : [],
      actorIds.length > 0
        ? db
            .select({ followeeId: follows.followeeId })
            .from(follows)
            .where(and(eq(follows.followerId, user.id), inArray(follows.followeeId, actorIds)))
        : [],
      actorIds.length > 0
        ? db
            .select({ targetId: followRequests.targetId })
            .from(followRequests)
            .where(
              and(
                eq(followRequests.requesterId, user.id),
                inArray(followRequests.targetId, actorIds),
              ),
            )
        : [],
    ]);
    const actorById = new Map(actorRows.map((actor) => [actor.id, actor] as const));
    const showById = new Map(showRows.map((show) => [show.id, show] as const));
    const viewerFollowIds = new Set(viewerFollowRows.map((row) => row.followeeId));
    const viewerRequestedIds = new Set(viewerRequestRows.map((row) => row.targetId));

    const page = rows.map((row) => {
      const actor = row.actorId ? actorById.get(row.actorId) : null;
      const show = row.showId ? showById.get(row.showId) : null;
      return {
        ...toDoc(row),
        actor: actor
          ? {
              _id: actor.id,
              username: actor.username,
              displayName: actor.displayName,
              avatarUrl: actor.avatarUrl ?? actor.image ?? null,
              viewerFollows: viewerFollowIds.has(actor.id),
              viewerRequested: viewerRequestedIds.has(actor.id),
            }
          : null,
        show: show ? toShowPreview(show) : null,
      };
    });
    const next = start + rows.length;
    return {
      page,
      continueCursor: String(next),
      isDone: rows.length < numItems,
    };
  },
  "notifications:getUnreadCount": async ({ req }) => {
    const userId = await getOptionalAuthUserId(req);
    if (!userId) return 0;
    const rows = await db
      .select({ value: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return Number(rows[0]?.value ?? 0);
  },
  "notifications:getPreferences": async ({ req }) => {
    const user = await requireAuthUser(req);
    return {
      ...resolveNotificationPreferences(user.notificationPreferences),
      digestHour: resolveDigestHour(user.notificationPreferences, userHasPro(user)),
    };
  },
  "notifications:getMutedShowIds": async ({ req }) => {
    const userId = await requireAuthUserId(req);
    const rows = await db
      .select({ showId: showNotificationMutes.showId })
      .from(showNotificationMutes)
      .where(eq(showNotificationMutes.userId, userId));
    return rows.map((row) => row.showId);
  },
  "notifications:getMutedShows": async ({ req }) => {
    const user = await requireAuthUser(req);
    const rows = await db
      .select({
        showId: showNotificationMutes.showId,
        createdAt: showNotificationMutes.createdAt,
        title: shows.title,
        posterUrl: shows.posterUrl,
      })
      .from(showNotificationMutes)
      .innerJoin(shows, eq(shows.id, showNotificationMutes.showId))
      .where(eq(showNotificationMutes.userId, user.id))
      .orderBy(desc(showNotificationMutes.createdAt));
    return rows;
  },
  "releaseCalendar:getIcalFeedUrl": async ({ req }) => {
    const user = await requireAuthUser(req);
    requirePro(user);
    const token = createCalendarFeedToken(user.id);
    const url = `https://plotlist.app/api/calendar/feed?token=${encodeURIComponent(token)}`;
    return { url, webcalUrl: url.replace(/^https:/, "webcal:") };
  },
  "traktImport:getStatus": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await getTraktImportStatus(user.id);
  },
};

export const mutationHandlers: Record<string, RpcHandler> = {
  "traktImport:cancel": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await cancelTraktImportJob(user.id);
  },
  "users:ensureProfile": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = ensureProfileArgs.parse(args ?? {});
    await moderateText("profile", [parsed.displayName, parsed.username]);
    const providedUsername = parsed.username
      ? parsed.username.toLowerCase().replace(/[^a-z0-9_]+/g, "")
      : user.username;
    const nextDisplayName = parsed.displayName ?? user.displayName ?? user.name ?? user.username;

    if (providedUsername) {
      await ensureUniqueUsername(providedUsername, user.id);
    }

    await db
      .update(users)
      .set({
        username: providedUsername ?? user.username,
        displayName: nextDisplayName,
        searchText: normalizeSearchText(
          `${nextDisplayName ?? ""} ${providedUsername ?? ""} ${user.name ?? ""}`,
        ),
        lastSeenAt: Date.now(),
      })
      .where(eq(users.id, user.id));

    const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    return rows[0] ? toClientUser(rows[0]) : null;
  },
  "users:updateProfile": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = updateProfileArgs.parse(args ?? {});
    if (typeof parsed.profileBackdropStorageId === "string") {
      requirePro(user);
    }
    await moderateText("profile", [parsed.displayName, parsed.bio, parsed.username]);
    const username = parsed.username
      ? parsed.username.toLowerCase().replace(/[^a-z0-9_]+/g, "")
      : user.username;

    if (username) {
      await ensureUniqueUsername(username, user.id);
    }

    await db
      .update(users)
      .set({
        username,
        displayName: parsed.displayName ?? user.displayName,
        bio: parsed.bio === undefined ? user.bio : parsed.bio,
        favoriteShowIds: parsed.favoriteShowIds ?? user.favoriteShowIds,
        favoriteGenres: parsed.favoriteGenres ?? user.favoriteGenres,
        avatarUrl: parsed.avatarStorageId ?? user.avatarUrl,
        profileBackdropUrl:
          parsed.profileBackdropStorageId === undefined
            ? user.profileBackdropUrl
            : parsed.profileBackdropStorageId,
        profileVisibility: parsed.profileVisibility
          ? resolveProfileVisibility({
              ...(user.profileVisibility ?? {}),
              ...parsed.profileVisibility,
            })
          : user.profileVisibility,
        releaseCalendarPreferences:
          parsed.releaseCalendarPreferences ?? user.releaseCalendarPreferences,
        streamingProviders:
          parsed.streamingProviders !== undefined
            ? normalizeStreamingProviderKeys(parsed.streamingProviders)
            : user.streamingProviders,
        searchText: normalizeSearchText(
          `${parsed.displayName ?? user.displayName ?? ""} ${username ?? ""} ${user.name ?? ""}`,
        ),
        lastSeenAt: Date.now(),
      })
      .where(eq(users.id, user.id));

    const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    return rows[0] ? toClientUser(rows[0]) : null;
  },
  "users:setOnboardingStep": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = setOnboardingStepArgs.parse(args ?? {});
    await db
      .update(users)
      .set({
        onboardingStep: parsed.step,
        onboardingCompletedAt: parsed.step === "complete" ? Date.now() : user.onboardingCompletedAt,
      })
      .where(eq(users.id, user.id));
    return { success: true, userId: user.id, step: parsed.step };
  },
  "users:deleteAccount": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await deleteAccount(user.id);
  },
  "storage:generateUploadUrl": async ({ req }) => {
    const user = await requireAuthUser(req);
    const origin = getRequestOrigin(req);
    const token = createUploadToken(user.id);
    return `${origin}/api/uploads/blob?token=${encodeURIComponent(token)}`;
  },
  "contacts:clearSync": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await clearContactSync(user.id);
  },
  "contacts:sendInvite": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const entryId = z.object({ entryId: z.string() }).parse(args ?? {}).entryId;
    await enforceRateLimit(rateLimitKey("contacts-invite", user.id), 30, 60 * 60 * 1000);
    return await markContactInvited(user.id, entryId);
  },
  "follows:follow": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = followArgs.parse(args ?? {});
    if (parsed.userIdToFollow === user.id) {
      return null;
    }

    await enforceRateLimit(`follow:${user.id}`, 30, 60_000);

    const followeeRows = await db
      .select({ id: users.id, isPrivate: users.isPrivate })
      .from(users)
      .where(eq(users.id, parsed.userIdToFollow))
      .limit(1);
    if (!followeeRows[0]) {
      throw new ApiError(404, "user_not_found", "That account no longer exists");
    }

    const block = await getBlockStatus(user.id, parsed.userIdToFollow);
    if (isBlockedEitherWay(block)) {
      // A blocked-by-them viewer gets the same message as a deleted account
      // so blocks stay undetectable.
      throw new ApiError(
        block.blockedByViewer ? 403 : 404,
        block.blockedByViewer ? "user_blocked" : "user_not_found",
        block.blockedByViewer
          ? "Unblock this account to follow them"
          : "That account no longer exists",
      );
    }

    // Private accounts collect requests instead of followers; the follow row
    // is only created when the owner approves.
    if (followeeRows[0].isPrivate) {
      const alreadyFollowing = await db
        .select({ id: follows.id })
        .from(follows)
        .where(and(eq(follows.followerId, user.id), eq(follows.followeeId, parsed.userIdToFollow)))
        .limit(1);
      if (alreadyFollowing[0]) {
        return { status: "following", followId: alreadyFollowing[0].id };
      }

      const requested = await db
        .insert(followRequests)
        .values({
          id: createId("followreq"),
          requesterId: user.id,
          targetId: parsed.userIdToFollow,
          createdAt: Date.now(),
        })
        .onConflictDoNothing({ target: [followRequests.requesterId, followRequests.targetId] })
        .returning({ id: followRequests.id });
      if (requested.length > 0) {
        deferBackgroundWork(
          notifyFollowRequest(user, parsed.userIdToFollow),
          "follow request notification",
        );
      }
      return { status: "requested" };
    }

    // Concurrent taps race here; the unique (follower, followee) index plus
    // onConflictDoNothing means exactly one request inserts, and only that
    // request touches the denormalized counters.
    const inserted = await db
      .insert(follows)
      .values({
        id: createId("follow"),
        followerId: user.id,
        followeeId: parsed.userIdToFollow,
        createdAt: Date.now(),
      })
      .onConflictDoNothing({ target: [follows.followerId, follows.followeeId] })
      .returning({ id: follows.id });

    if (inserted.length === 0) {
      const existing = await db
        .select({ id: follows.id })
        .from(follows)
        .where(
          and(eq(follows.followerId, user.id), eq(follows.followeeId, parsed.userIdToFollow)),
        )
        .limit(1);
      return existing[0] ? { status: "following", followId: existing[0].id } : null;
    }

    await Promise.all([
      db
        .update(users)
        .set({ countsFollowing: sql`${users.countsFollowing} + 1` })
        .where(eq(users.id, user.id)),
      db
        .update(users)
        .set({ countsFollowers: sql`${users.countsFollowers} + 1` })
        .where(eq(users.id, parsed.userIdToFollow)),
    ]);

    // Neither the notification nor the feed fan-out gates the response.
    // Followers hear about new connections in their feed; private-account
    // follows go through the request path and deliberately never fan out.
    deferBackgroundWork(notifyFollow(user, parsed.userIdToFollow), "follow notification");
    deferBackgroundWork(
      addFeedForFollowers(user.id, "follow", parsed.userIdToFollow, null, Date.now()),
      "follow feed fan-out",
    );

    return { status: "following", followId: inserted[0].id };
  },
  "follows:unfollow": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = unfollowArgs.parse(args ?? {});

    await enforceRateLimit(`unfollow:${user.id}`, 60, 60_000);

    // Unfollow also withdraws a pending request so the client's "Requested"
    // button can cancel through the same mutation.
    await db
      .delete(followRequests)
      .where(
        and(
          eq(followRequests.requesterId, user.id),
          eq(followRequests.targetId, parsed.userIdToUnfollow),
        ),
      );
    await removeFollowRequestNotification(parsed.userIdToUnfollow, user.id);

    // Delete-by-pair with returning keeps this atomic: whichever concurrent
    // request removes the row is the only one that decrements the counters.
    const deleted = await db
      .delete(follows)
      .where(
        and(eq(follows.followerId, user.id), eq(follows.followeeId, parsed.userIdToUnfollow)),
      )
      .returning({ id: follows.id });
    if (deleted.length === 0) {
      return null;
    }

    await Promise.all([
      db
        .update(users)
        .set({ countsFollowing: sql`max(0, ${users.countsFollowing} - 1)` })
        .where(eq(users.id, user.id)),
      db
        .update(users)
        .set({ countsFollowers: sql`max(0, ${users.countsFollowers} - 1)` })
        .where(eq(users.id, parsed.userIdToUnfollow)),
      db
        .delete(feedItems)
        .where(
          and(
            eq(feedItems.type, "follow"),
            eq(feedItems.actorId, user.id),
            eq(feedItems.targetId, parsed.userIdToUnfollow),
          ),
        ),
    ]);

    return { success: true };
  },
  "followRequests:accept": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ requesterId: z.string().min(1) }).parse(args ?? {});
    const accepted = await acceptFollowRequestEdge(user, parsed.requesterId);
    return { success: true, accepted };
  },
  "followRequests:decline": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ requesterId: z.string().min(1) }).parse(args ?? {});
    await db
      .delete(followRequests)
      .where(
        and(
          eq(followRequests.requesterId, parsed.requesterId),
          eq(followRequests.targetId, user.id),
        ),
      );
    await removeFollowRequestNotification(user.id, parsed.requesterId);
    return { success: true };
  },
  "blocks:block": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ userId: z.string().min(1) }).parse(args ?? {});
    if (parsed.userId === user.id) {
      throw new ApiError(400, "cannot_block_self", "You can't block yourself");
    }

    await enforceRateLimit(`block:${user.id}`, 30, 60_000);

    const targetRows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, parsed.userId))
      .limit(1);
    if (!targetRows[0]) {
      throw new ApiError(404, "user_not_found", "That account no longer exists");
    }

    await db
      .insert(blocks)
      .values({
        id: createId("block"),
        blockerId: user.id,
        blockedId: parsed.userId,
        createdAt: Date.now(),
      })
      .onConflictDoNothing({ target: [blocks.blockerId, blocks.blockedId] });

    // Blocking severs the relationship in both directions: follows, pending
    // requests, their inbox rows, and any feed items fanned out either way.
    await Promise.all([
      severFollowEdge(user.id, parsed.userId),
      severFollowEdge(parsed.userId, user.id),
    ]);
    await db
      .delete(followRequests)
      .where(
        or(
          and(eq(followRequests.requesterId, user.id), eq(followRequests.targetId, parsed.userId)),
          and(eq(followRequests.requesterId, parsed.userId), eq(followRequests.targetId, user.id)),
        ),
      );
    await Promise.all([
      removeFollowRequestNotification(user.id, parsed.userId),
      removeFollowRequestNotification(parsed.userId, user.id),
    ]);
    await Promise.all([
      db
        .delete(feedItems)
        .where(and(eq(feedItems.ownerId, user.id), eq(feedItems.actorId, parsed.userId))),
      db
        .delete(feedItems)
        .where(and(eq(feedItems.ownerId, parsed.userId), eq(feedItems.actorId, user.id))),
    ]);

    return { success: true };
  },
  "blocks:unblock": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ userId: z.string().min(1) }).parse(args ?? {});
    await db
      .delete(blocks)
      .where(and(eq(blocks.blockerId, user.id), eq(blocks.blockedId, parsed.userId)));
    return { success: true };
  },
  "users:updatePrivacy": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const visibilityValue = z.enum([...PROFILE_VISIBILITY_VALUES, "following"]);
    const parsed = z
      .object({
        isPrivate: z.boolean().optional(),
        profileVisibility: z
          .object({
            favorites: visibilityValue.optional(),
            currentlyWatching: visibilityValue.optional(),
            watchlist: visibilityValue.optional(),
          })
          .optional(),
      })
      .parse(args ?? {});

    const nextVisibility = parsed.profileVisibility
      ? resolveProfileVisibility({
          ...(user.profileVisibility ?? {}),
          ...parsed.profileVisibility,
        })
      : user.profileVisibility;

    await db
      .update(users)
      .set({
        isPrivate: parsed.isPrivate ?? user.isPrivate,
        profileVisibility: nextVisibility,
        lastSeenAt: Date.now(),
      })
      .where(eq(users.id, user.id));

    // Switching to public approves everyone who was waiting, matching what
    // users expect from other social apps.
    if (parsed.isPrivate === false && user.isPrivate) {
      const pending = await db
        .select({ requesterId: followRequests.requesterId })
        .from(followRequests)
        .where(eq(followRequests.targetId, user.id));
      for (const request of pending) {
        await acceptFollowRequestEdge(user, request.requesterId);
      }
    }

    const rows = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    return rows[0] ? toClientUser(rows[0]) : null;
  },
  "likes:toggle": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = likeTargetArgs.parse(args ?? {});
    const existing = await db
      .select()
      .from(likes)
      .where(and(eq(likes.userId, user.id), eq(likes.targetType, parsed.targetType), eq(likes.targetId, parsed.targetId)))
      .limit(1);
    if (existing[0]) {
      await db.delete(likes).where(eq(likes.id, existing[0].id));
      return false;
    }
    await assertTargetOwnerNotBlocked(user.id, parsed.targetType, parsed.targetId);
    const id = createId("like");
    await db.insert(likes).values({ id, userId: user.id, targetType: parsed.targetType, targetId: parsed.targetId, createdAt: Date.now() });
    deferBackgroundWork(notifyLike(user, parsed.targetType, parsed.targetId), "like notification");
    return true;
  },
  "comments:add": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = targetArgs
      .extend({ text: z.string().min(1), parentId: z.string().optional() })
      .parse(args ?? {});
    if (parsed.targetType === "list") {
      // Owners can switch comments off per list; enforce it server-side so a
      // stale client can't post through a disabled thread.
      const listRows = await db.select().from(lists).where(eq(lists.id, parsed.targetId)).limit(1);
      if (!listRows[0]) {
        throw new ApiError(404, "list_not_found", "List not found");
      }
      if (!listRows[0].commentsEnabled) {
        throw new ApiError(403, "comments_disabled", "Comments are turned off for this list.");
      }
    }
    let parentAuthorId: string | null = null;
    if (parsed.parentId) {
      const parentRows = await db
        .select()
        .from(comments)
        .where(eq(comments.id, parsed.parentId))
        .limit(1);
      const parent = parentRows[0];
      // A reply must land in the thread it claims to be part of; a stale or
      // forged parentId otherwise attaches it to an unrelated conversation.
      if (!parent || parent.targetType !== parsed.targetType || parent.targetId !== parsed.targetId) {
        throw new ApiError(404, "comment_not_found", "That comment is no longer available");
      }
      const block = await getBlockStatus(user.id, parent.authorId);
      if (isBlockedEitherWay(block)) {
        throw new ApiError(404, "comment_not_found", "That comment is no longer available");
      }
      parentAuthorId = parent.authorId;
    }
    await moderateText("comment", [parsed.text]);
    await assertTargetOwnerNotBlocked(user.id, parsed.targetType, parsed.targetId);
    const id = createId("comment");
    await db.insert(comments).values({ id, authorId: user.id, targetType: parsed.targetType, targetId: parsed.targetId, parentId: parsed.parentId ?? null, text: parsed.text, createdAt: Date.now() });
    deferBackgroundWork(
      notifyComment(user, parsed.targetType, parsed.targetId, id, parsed.text, parentAuthorId),
      "comment notification",
    );
    const rows = await db.select().from(comments).where(eq(comments.id, id)).limit(1);
    return rows[0]
      ? { comment: { ...toDoc(rows[0]), likeCount: 0, viewerLiked: false }, author: toClientUser(user), replies: [] }
      : null;
  },
  "comments:deleteComment": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const commentId = z.object({ commentId: z.string() }).parse(args ?? {}).commentId;
    const rows = await db.select().from(comments).where(eq(comments.id, commentId)).limit(1);
    if (rows[0] && (rows[0].authorId === user.id || user.isAdmin)) {
      // Removing a comment takes its whole reply subtree with it (the ALTER
      // that added parent_id couldn't carry ON DELETE CASCADE, so walk it
      // here) and clears the likes that pointed at any removed comment.
      const doomedIds = [rows[0].id];
      let frontier = [rows[0].id];
      while (frontier.length > 0) {
        const childIds: string[] = [];
        for (const chunk of chunkForSqlParams(frontier, 1)) {
          const childRows = await db
            .select({ id: comments.id })
            .from(comments)
            .where(inArray(comments.parentId, chunk));
          childIds.push(...childRows.map((row) => row.id));
        }
        doomedIds.push(...childIds);
        frontier = childIds;
      }
      for (const chunk of chunkForSqlParams(doomedIds, 1)) {
        await db.delete(comments).where(inArray(comments.id, chunk));
        await db
          .delete(likes)
          .where(and(eq(likes.targetType, "comment"), inArray(likes.targetId, chunk)));
      }
    }
    return { success: true };
  },
  "watchStates:setStatus": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        showId: z.string(),
        // "completed" still arrives from old clients; it means "I watched it
        // all" and resolves to finished/caught_up below, same as "finished".
        status: z.enum([
          "watchlist",
          "watching",
          "caught_up",
          "finished",
          "paused",
          "dropped",
          "completed",
        ]),
      })
      .parse(args ?? {});
    const now = Date.now();
    const isWatchedAll =
      parsed.status === "completed" ||
      parsed.status === "finished" ||
      parsed.status === "caught_up";

    let status: WatchStatus = isWatchedAll
      ? "finished"
      : (parsed.status as WatchStatus);
    if (isWatchedAll) {
      // "Watched it all" writes every released episode into progress first,
      // then lands on the tier the show's air status supports: finished for
      // ended shows, caught_up for returning ones. A backfill hiccup falls
      // back to the user's literal choice — a retap retries it (idempotent).
      try {
        // Show, slim details and current progress arrive in one round trip;
        // the backfill writes against them and hands back the resulting
        // progress, so the tier resolves without re-reading anything.
        const [contextRows, existingProgress] = await db.batch([
          selectShowMetadataContextRows(parsed.showId),
          selectEpisodeProgressPositions(user.id, parsed.showId),
        ]);
        const context = showMetadataContextFromRows(contextRows);
        const backfill = await backfillReleasedEpisodes(user.id, parsed.showId, now, {
          context,
          existingProgress,
        });
        const facts = computeShowProgressFactsFromContext(
          { ...context, detailPayload: backfill.detailPayload },
          backfill.progressRows ?? existingProgress,
        );
        status = resolveWatchTier(facts);
        if (status === "watching" && facts.releasedCount === 0) {
          // Metadata too thin to judge: honor the user's statement instead
          // of downgrading it to watching.
          status = parsed.status === "caught_up" ? "caught_up" : "finished";
        }
      } catch (error) {
        console.error("Watched-status episode backfill failed:", error);
        status = parsed.status === "caught_up" ? "caught_up" : "finished";
      }
    }

    // One upsert replaces the old read-then-update/insert pair; on conflict
    // SQLite's RETURNING yields the existing row's id.
    const upserted = await db
      .insert(watchStates)
      .values({ id: createId("state"), userId: user.id, showId: parsed.showId, status, updatedAt: now })
      .onConflictDoUpdate({
        target: [watchStates.userId, watchStates.showId],
        set: { status, updatedAt: now },
      })
      .returning({ id: watchStates.id });
    if (upserted[0]) {
      return upserted[0].id;
    }
    const existing = await db
      .select({ id: watchStates.id })
      .from(watchStates)
      .where(and(eq(watchStates.userId, user.id), eq(watchStates.showId, parsed.showId)))
      .limit(1);
    if (!existing[0]) {
      throw new ApiError(500, "watch_state_write_failed", "Couldn't save the watch status");
    }
    return existing[0].id;
  },
  "watchStates:removeStatus": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const showId = z.object({ showId: z.string() }).parse(args ?? {}).showId;
    await db.delete(watchStates).where(and(eq(watchStates.userId, user.id), eq(watchStates.showId, showId)));
    return { success: true };
  },
  "watchLogs:deleteLog": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const logId = z.object({ logId: z.string() }).parse(args ?? {}).logId;
    await db.delete(watchLogs).where(and(eq(watchLogs.id, logId), eq(watchLogs.userId, user.id)));
    await db.delete(feedItems).where(and(eq(feedItems.type, "log"), eq(feedItems.targetId, logId)));
    return { success: true };
  },
  // The deliberate "log a viewing" action, at any scope: episode (season +
  // episode set), whole season (season only), or whole show (neither).
  // Append-only — logging an episode a third time is a third row — with an
  // independent date (exact, backdated day/month/year, or unknown) and
  // optional per-viewing rating/reaction/note.
  "watchLogs:logWatch": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        showId: z.string(),
        seasonNumber: z.number().int().min(0).optional(),
        episodeNumber: z.number().int().min(0).optional(),
        episodeTitle: z.string().optional(),
        watchedAt: z.number().optional(),
        watchedOn: z.string().optional(),
        datePrecision: z.enum(WATCH_LOG_DATE_PRECISIONS).optional(),
        utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
        note: z.string().max(2000).optional(),
        rating: z.number().min(0.5).max(5).optional(),
        reaction: z.string().min(1).max(16).optional(),
        isRewatch: z.boolean().optional(),
        // Whether the log should also mark unwatched episodes as watched
        // (default yes — logging a viewing implies you've seen it).
        markWatched: z.boolean().optional(),
        // Season scope only: the episodes to mark watched alongside the log.
        markEpisodes: z
          .array(z.object({ episodeNumber: z.number().int().min(0), title: z.string().optional() }))
          .max(500)
          .optional(),
      })
      .parse(args ?? {});
    if (parsed.episodeNumber != null && parsed.seasonNumber == null) {
      throw new ApiError(400, "invalid_scope", "An episode log needs its season number");
    }
    const note = parsed.note?.trim() || null;
    await moderateText("log", [note ?? undefined]);
    const now = Date.now();
    const resolved = resolveWatchLogDate(parsed, now);
    const isEpisodeScope = parsed.seasonNumber != null && parsed.episodeNumber != null;

    // For episode scope the progress table decides rewatch-ness (already
    // watched = rewatch) unless the client overrides it.
    let alreadyWatched = false;
    // Show metadata (existence check + status re-resolve) rides the same
    // round trip as the progress lookup when an episode is in scope.
    let context: ShowMetadataContext | null = null;
    if (isEpisodeScope) {
      const [existing, contextRows] = await db.batch([
        db
          .select({ id: episodeProgress.id })
          .from(episodeProgress)
          .where(
            and(
              eq(episodeProgress.userId, user.id),
              eq(episodeProgress.showId, parsed.showId),
              eq(episodeProgress.seasonNumber, parsed.seasonNumber!),
              eq(episodeProgress.episodeNumber, parsed.episodeNumber!),
            ),
          )
          .limit(1),
        selectShowMetadataContextRows(parsed.showId),
      ]);
      alreadyWatched = Boolean(existing[0]);
      context = showMetadataContextFromRows(contextRows);
    }
    const isRewatch = parsed.isRewatch ?? alreadyWatched;

    // Logging implies watched: fill progress idempotently (never duplicate,
    // never create the plain auto-log — this log IS the diary entry).
    if (parsed.markWatched !== false) {
      if (isEpisodeScope && !alreadyWatched) {
        const resolvedContext = context ?? (await loadShowMetadataContext(parsed.showId));
        await assertEpisodeExistsForMark(
          parsed.showId,
          parsed.seasonNumber!,
          parsed.episodeNumber!,
          resolvedContext,
        );
        const created = await insertEpisodeProgressOnce({
          userId: user.id,
          showId: parsed.showId,
          seasonNumber: parsed.seasonNumber!,
          episodeNumber: parsed.episodeNumber!,
          watchedAt: resolved.watchedAt,
        });
        if (created) {
          await syncWatchStateAfterEpisodeChange(
            user.id,
            parsed.showId,
            now,
            "marked",
            resolvedContext,
          );
        }
      } else if (!isEpisodeScope && parsed.seasonNumber != null && parsed.markEpisodes?.length) {
        const resolvedContext = context ?? (await loadShowMetadataContext(parsed.showId));
        const seasonSummaries = await readShowSeasonSummaries(parsed.showId, resolvedContext);
        const markable = seasonSummaries
          ? parsed.markEpisodes.filter((episode) =>
              isEpisodeVerified(
                { seasonNumber: parsed.seasonNumber!, episodeNumber: episode.episodeNumber },
                seasonSummaries,
              ),
            )
          : parsed.markEpisodes;
        // One batched round trip for the whole season instead of one insert
        // per episode; RETURNING says whether anything actually landed.
        const insertStatements = chunkForSqlParams(markable, 6, 80).map((chunk) =>
          db
            .insert(episodeProgress)
            .values(
              chunk.map((episode) => ({
                id: createId("episode"),
                userId: user.id,
                showId: parsed.showId,
                seasonNumber: parsed.seasonNumber!,
                episodeNumber: episode.episodeNumber,
                watchedAt: resolved.watchedAt,
              })),
            )
            .onConflictDoNothing({
              target: [
                episodeProgress.userId,
                episodeProgress.showId,
                episodeProgress.seasonNumber,
                episodeProgress.episodeNumber,
              ],
            })
            .returning({ id: episodeProgress.id }),
        );
        const insertResults =
          insertStatements.length > 0
            ? await db.batch(
                insertStatements as [
                  (typeof insertStatements)[number],
                  ...(typeof insertStatements)[number][],
                ],
              )
            : [];
        const createdAny = insertResults.some((rows) => rows.length > 0);
        if (createdAny) {
          await syncWatchStateAfterEpisodeChange(
            user.id,
            parsed.showId,
            now,
            "marked",
            resolvedContext,
          );
        }
      }
    }

    const logId = createId("log");
    await db.insert(watchLogs).values({
      id: logId,
      userId: user.id,
      showId: parsed.showId,
      watchedAt: resolved.watchedAt,
      note,
      seasonNumber: parsed.seasonNumber ?? null,
      episodeNumber: parsed.episodeNumber ?? null,
      episodeTitle: parsed.episodeTitle ?? null,
      datePrecision: resolved.datePrecision,
      watchedOn: resolved.watchedOn,
      createdAt: now,
      rating: parsed.rating ?? null,
      reaction: parsed.reaction?.trim() || null,
      isRewatch,
    });
    // One feed item per logged viewing, stamped "now" so a backdated entry
    // surfaces to followers when it was logged, not buried years deep. The
    // fan-out never gates the response.
    deferBackgroundWork(
      addFeedForFollowers(user.id, "log", logId, parsed.showId, now),
      "watch log feed fan-out",
    );
    return logId;
  },
  // Every field of a logged viewing is editable independently — including
  // its date — without touching any other viewing of the same episode.
  "watchLogs:updateLog": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        logId: z.string(),
        watchedAt: z.number().optional(),
        watchedOn: z.string().nullable().optional(),
        datePrecision: z.enum(WATCH_LOG_DATE_PRECISIONS).optional(),
        utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
        note: z.string().max(2000).nullable().optional(),
        rating: z.number().min(0.5).max(5).nullable().optional(),
        reaction: z.string().max(16).nullable().optional(),
        isRewatch: z.boolean().optional(),
      })
      .parse(args ?? {});
    const rows = await db
      .select()
      .from(watchLogs)
      .where(and(eq(watchLogs.id, parsed.logId), eq(watchLogs.userId, user.id)))
      .limit(1);
    const log = rows[0];
    if (!log) {
      throw new ApiError(404, "log_not_found", "That diary entry no longer exists");
    }
    const note = parsed.note === undefined ? undefined : parsed.note?.trim() || null;
    if (note) {
      await moderateText("log", [note]);
    }

    // Any date field present re-resolves the full date triple, so precision,
    // calendar period, and sort key can never drift apart.
    const hasDateChange =
      parsed.datePrecision !== undefined ||
      parsed.watchedOn !== undefined ||
      parsed.watchedAt !== undefined;
    const resolved = hasDateChange
      ? resolveWatchLogDate(
          {
            watchedAt: parsed.watchedAt,
            watchedOn: parsed.watchedOn ?? undefined,
            datePrecision: parsed.datePrecision,
            utcOffsetMinutes: parsed.utcOffsetMinutes,
          },
          Date.now(),
        )
      : null;

    await db
      .update(watchLogs)
      .set({
        ...(resolved
          ? {
              watchedAt: resolved.watchedAt,
              watchedOn: resolved.watchedOn,
              datePrecision: resolved.datePrecision,
            }
          : {}),
        ...(note !== undefined ? { note } : {}),
        ...(parsed.rating !== undefined ? { rating: parsed.rating } : {}),
        ...(parsed.reaction !== undefined ? { reaction: parsed.reaction?.trim() || null } : {}),
        ...(parsed.isRewatch !== undefined ? { isRewatch: parsed.isRewatch } : {}),
      })
      .where(eq(watchLogs.id, log.id));
    return { success: true };
  },
  "reviews:create": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({
      showId: z.string(),
      rating: z.number(),
      reviewText: z.string().optional(),
      spoiler: z.boolean().optional(),
      seasonNumber: z.number().optional(),
      episodeNumber: z.number().optional(),
      episodeTitle: z.string().optional(),
    }).parse(args ?? {});
    await moderateText("review", [parsed.reviewText]);
    const now = Date.now();
    // One review per user per target: repeat submissions replace the existing
    // show review (or episode review for the same S/E) instead of stacking.
    const existing = await db
      .select()
      .from(reviews)
      .where(
        and(
          eq(reviews.authorId, user.id),
          eq(reviews.showId, parsed.showId),
          parsed.seasonNumber != null
            ? eq(reviews.seasonNumber, parsed.seasonNumber)
            : isNull(reviews.seasonNumber),
          parsed.episodeNumber != null
            ? eq(reviews.episodeNumber, parsed.episodeNumber)
            : isNull(reviews.episodeNumber),
        ),
      )
      .limit(1);
    if (existing[0]) {
      await db.update(reviews).set({
        rating: parsed.rating,
        reviewText: parsed.reviewText ?? null,
        spoiler: parsed.spoiler ?? false,
        episodeTitle: parsed.episodeTitle ?? existing[0].episodeTitle,
        updatedAt: now,
      }).where(eq(reviews.id, existing[0].id));
      // Followers already saw the original review; edits don't re-fan.
      return existing[0].id;
    }
    const id = createId("review");
    await db.insert(reviews).values({
      id,
      authorId: user.id,
      showId: parsed.showId,
      rating: parsed.rating,
      reviewText: parsed.reviewText ?? null,
      spoiler: parsed.spoiler ?? false,
      seasonNumber: parsed.seasonNumber ?? null,
      episodeNumber: parsed.episodeNumber ?? null,
      episodeTitle: parsed.episodeTitle ?? null,
      createdAt: now,
      updatedAt: now,
    });
    deferBackgroundWork(
      addFeedForFollowers(user.id, "review", id, parsed.showId, now),
      "review feed fan-out",
    );
    return id;
  },
  "reviews:rateEpisode": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({
      showId: z.string(),
      seasonNumber: z.number(),
      episodeNumber: z.number(),
      episodeTitle: z.string().optional(),
      rating: z.number(),
      // Omitted -> keep the existing note; empty string or null -> clear it.
      reviewText: z.string().nullable().optional(),
    }).parse(args ?? {});
    // No-op unless the user actually wrote a note, so plain star taps stay fast.
    await moderateText("review", [parsed.reviewText]);
    const existing = await db.select().from(reviews).where(and(eq(reviews.authorId, user.id), eq(reviews.showId, parsed.showId), eq(reviews.seasonNumber, parsed.seasonNumber), eq(reviews.episodeNumber, parsed.episodeNumber))).limit(1);
    const now = Date.now();
    const normalizedText =
      parsed.reviewText === undefined ? undefined : parsed.reviewText?.trim() || null;
    if (existing[0]) {
      await db.update(reviews).set({
        rating: parsed.rating,
        episodeTitle: parsed.episodeTitle ?? existing[0].episodeTitle,
        ...(normalizedText !== undefined ? { reviewText: normalizedText } : {}),
        updatedAt: now,
      }).where(eq(reviews.id, existing[0].id));
      return existing[0].id;
    }
    const id = createId("review");
    await db.insert(reviews).values({ id, authorId: user.id, showId: parsed.showId, rating: parsed.rating, reviewText: normalizedText ?? null, spoiler: false, seasonNumber: parsed.seasonNumber, episodeNumber: parsed.episodeNumber, episodeTitle: parsed.episodeTitle ?? null, createdAt: now, updatedAt: now });
    // First rating of an episode reaches followers like any other review;
    // later rating tweaks on the same episode don't re-fan.
    deferBackgroundWork(
      addFeedForFollowers(user.id, "review", id, parsed.showId, now),
      "episode rating feed fan-out",
    );
    return id;
  },
  "reviews:removeEpisodeRating": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ showId: z.string(), seasonNumber: z.number(), episodeNumber: z.number() }).parse(args ?? {});
    await db.delete(reviews).where(and(eq(reviews.authorId, user.id), eq(reviews.showId, parsed.showId), eq(reviews.seasonNumber, parsed.seasonNumber), eq(reviews.episodeNumber, parsed.episodeNumber)));
    return { success: true };
  },
  "reviews:deleteReview": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const reviewId = z.object({ reviewId: z.string() }).parse(args ?? {}).reviewId;
    await db.delete(reviews).where(and(eq(reviews.id, reviewId), eq(reviews.authorId, user.id)));
    await db.delete(feedItems).where(and(eq(feedItems.type, "review"), eq(feedItems.targetId, reviewId)));
    return { success: true };
  },
  "lists:create": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        title: z.string().min(1).max(100),
        description: z.string().max(500).optional(),
        isPublic: z.boolean().optional(),
        commentsEnabled: z.boolean().optional(),
        // Seeds the list with a first show so "new list" flows from a show
        // page land fully formed in one round trip.
        showId: z.string().optional(),
      })
      .parse(args ?? {});
    const title = parsed.title.trim();
    if (!title) {
      throw new ApiError(400, "invalid_title", "Give your list a name.");
    }
    await moderateText("list", [title, parsed.description]);
    const id = createId("list");
    const now = Date.now();
    await db.insert(lists).values({
      id,
      ownerId: user.id,
      title,
      description: parsed.description?.trim() || null,
      isPublic: parsed.isPublic ?? true,
      commentsEnabled: parsed.commentsEnabled ?? true,
      coverUrl: null,
      createdAt: now,
      updatedAt: now,
    });
    if (parsed.showId) {
      const showRows = await db.select().from(shows).where(eq(shows.id, parsed.showId)).limit(1);
      if (showRows[0]) {
        await db.insert(listItems).values({
          id: createId("listitem"),
          listId: id,
          showId: parsed.showId,
          position: 1,
          addedAt: now,
        });
      }
    }
    if (parsed.isPublic ?? true) {
      deferBackgroundWork(
        addFeedForFollowers(user.id, "list", id, null, now),
        "list feed fan-out",
      );
    }
    return id;
  },
  // "Save this vibe": turn an Ask Plotlist query into a smart list that
  // refreshes as new shows are ingested. Pro-only (enforced inside).
  "lists:createFromVibe": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        query: z.string().min(2).max(300),
        constraints: askConstraintsSchema,
        title: z.string().max(100).optional(),
      })
      .parse(args ?? {});
    return await createVibeList(user, parsed);
  },
  "lists:update": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        listId: z.string(),
        title: z.string().min(1).max(100).optional(),
        description: z.string().max(500).nullable().optional(),
        isPublic: z.boolean().optional(),
        commentsEnabled: z.boolean().optional(),
      })
      .parse(args ?? {});
    const listRows = await db
      .select()
      .from(lists)
      .where(and(eq(lists.id, parsed.listId), eq(lists.ownerId, user.id)))
      .limit(1);
    if (!listRows[0]) throw new ApiError(404, "list_not_found", "List not found");
    await moderateText("list", [parsed.title, parsed.description]);
    const updates: Partial<typeof lists.$inferInsert> = { updatedAt: Date.now() };
    if (parsed.title !== undefined) {
      const title = parsed.title.trim();
      if (!title) {
        throw new ApiError(400, "invalid_title", "Give your list a name.");
      }
      updates.title = title;
    }
    if (parsed.description !== undefined) {
      updates.description = parsed.description?.trim() || null;
    }
    if (parsed.isPublic !== undefined) {
      updates.isPublic = parsed.isPublic;
    }
    if (parsed.commentsEnabled !== undefined) {
      updates.commentsEnabled = parsed.commentsEnabled;
    }
    await db.update(lists).set(updates).where(eq(lists.id, parsed.listId));
    return { success: true };
  },
  "lists:deleteList": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const listId = z.object({ listId: z.string() }).parse(args ?? {}).listId;
    const listRows = await db
      .select()
      .from(lists)
      .where(and(eq(lists.id, listId), eq(lists.ownerId, user.id)))
      .limit(1);
    if (!listRows[0]) {
      // Already gone (double-tap or another device) — deleting is idempotent.
      return { success: true };
    }
    await db.delete(listItems).where(eq(listItems.listId, listId));
    await db.delete(listFollows).where(eq(listFollows.listId, listId));
    await db.delete(comments).where(and(eq(comments.targetType, "list"), eq(comments.targetId, listId)));
    await db.delete(likes).where(and(eq(likes.targetType, "list"), eq(likes.targetId, listId)));
    await db.delete(feedItems).where(and(eq(feedItems.type, "list"), eq(feedItems.targetId, listId)));
    await db.delete(lists).where(and(eq(lists.id, listId), eq(lists.ownerId, user.id)));
    return { success: true };
  },
  "lists:follow": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const listId = z.object({ listId: z.string() }).parse(args ?? {}).listId;
    const list = await getViewableList(listId, user.id);
    if (!list) throw new ApiError(404, "list_not_found", "List not found");
    if (list.ownerId === user.id) {
      throw new ApiError(400, "own_list", "You already own this list.");
    }
    const existing = await db
      .select()
      .from(listFollows)
      .where(and(eq(listFollows.listId, listId), eq(listFollows.userId, user.id)))
      .limit(1);
    if (!existing[0]) {
      await db.insert(listFollows).values({
        id: createId("listfollow"),
        listId,
        userId: user.id,
        createdAt: Date.now(),
      });
      deferBackgroundWork(
        notifyListFollow(user, list.ownerId, listId, list.title),
        "list follow notification",
      );
    }
    return { following: true };
  },
  "lists:unfollow": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const listId = z.object({ listId: z.string() }).parse(args ?? {}).listId;
    await db
      .delete(listFollows)
      .where(and(eq(listFollows.listId, listId), eq(listFollows.userId, user.id)));
    return { following: false };
  },
  "listItems:toggle": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ listId: z.string(), showId: z.string() }).parse(args ?? {});
    const listRows = await db.select().from(lists).where(and(eq(lists.id, parsed.listId), eq(lists.ownerId, user.id))).limit(1);
    if (!listRows[0]) throw new ApiError(404, "list_not_found", "List not found");
    const now = Date.now();
    const existing = await db.select().from(listItems).where(and(eq(listItems.listId, parsed.listId), eq(listItems.showId, parsed.showId))).limit(1);
    if (existing[0]) {
      await db.delete(listItems).where(eq(listItems.id, existing[0].id));
      const removalUpdates: Partial<typeof lists.$inferInsert> = { updatedAt: now };
      if (listRows[0].vibeQuery) {
        // Smart lists remember owner removals so refresh never re-adds them.
        removalUpdates.vibeExcludedShowIds = appendVibeExclusion(
          listRows[0].vibeExcludedShowIds,
          parsed.showId,
        );
      }
      await db.update(lists).set(removalUpdates).where(eq(lists.id, parsed.listId));
      return false;
    }
    // MAX(position) instead of COUNT: removals leave gaps, and count-based
    // positions collide with survivors (unique list+show index aside, two
    // rows sharing a position breaks ordering).
    const maxRows = await db
      .select({ maxPosition: sql<number>`coalesce(max(${listItems.position}), 0)` })
      .from(listItems)
      .where(eq(listItems.listId, parsed.listId));
    const id = createId("listitem");
    await db.insert(listItems).values({
      id,
      listId: parsed.listId,
      showId: parsed.showId,
      position: Number(maxRows[0]?.maxPosition ?? 0) + 1,
      addedAt: now,
    });
    const addUpdates: Partial<typeof lists.$inferInsert> = { updatedAt: now };
    if (
      listRows[0].vibeQuery &&
      (listRows[0].vibeExcludedShowIds ?? []).includes(parsed.showId)
    ) {
      // Manually re-adding a show forgives its earlier removal.
      addUpdates.vibeExcludedShowIds = (listRows[0].vibeExcludedShowIds ?? []).filter(
        (excludedId) => excludedId !== parsed.showId,
      );
    }
    await db.update(lists).set(addUpdates).where(eq(lists.id, parsed.listId));
    return true;
  },
  "listItems:reorder": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ listId: z.string(), orderedIds: z.array(z.string()).optional(), itemIds: z.array(z.string()).optional() }).parse(args ?? {});
    const listRows = await db.select().from(lists).where(and(eq(lists.id, parsed.listId), eq(lists.ownerId, user.id))).limit(1);
    if (!listRows[0]) throw new ApiError(404, "list_not_found", "List not found");
    const ids = parsed.orderedIds ?? parsed.itemIds ?? [];
    // Scoped to the list so stray ids can't renumber another list's rows.
    await Promise.all(
      ids.map((id, index) =>
        db
          .update(listItems)
          .set({ position: index + 1 })
          .where(and(eq(listItems.id, id), eq(listItems.listId, parsed.listId))),
      ),
    );
    await db.update(lists).set({ updatedAt: Date.now() }).where(eq(lists.id, parsed.listId));
    return { success: true };
  },
  "episodeProgress:toggleEpisode": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ showId: z.string(), seasonNumber: z.number(), episodeNumber: z.number(), episodeTitle: z.string().optional(), createLog: z.boolean().optional() }).parse(args ?? {});
    const now = Date.now();
    // The current progress row and the show's metadata don't depend on each
    // other, so both come back in one round trip; the metadata then feeds
    // the existence check and the status re-resolve instead of being re-read
    // at every step (this tap used to cost ~12 serial D1 round trips).
    const [existingRows, contextRows] = await db.batch([
      db
        .select({ id: episodeProgress.id })
        .from(episodeProgress)
        .where(
          and(
            eq(episodeProgress.userId, user.id),
            eq(episodeProgress.showId, parsed.showId),
            eq(episodeProgress.seasonNumber, parsed.seasonNumber),
            eq(episodeProgress.episodeNumber, parsed.episodeNumber),
          ),
        )
        .limit(1),
      selectShowMetadataContextRows(parsed.showId),
    ]);
    const context = showMetadataContextFromRows(contextRows);
    const existing = existingRows[0];
    if (existing) {
      // Unmark: the progress row and its plain auto-log go in one batch; the
      // feed cleanup and the status re-resolve don't read each other.
      const [, deletedLogs] = await db.batch([
        db.delete(episodeProgress).where(eq(episodeProgress.id, existing.id)),
        deletePlainEpisodeWatchLogsStatement({
          userId: user.id,
          showId: parsed.showId,
          seasonNumber: parsed.seasonNumber,
          episodeNumber: parsed.episodeNumber,
        }),
      ]);
      await Promise.all([
        deleteFeedItemsForWatchLogs(deletedLogs.map((row) => row.id)),
        syncWatchStateAfterEpisodeChange(user.id, parsed.showId, now, "unmarked", context),
      ]);
      return false;
    }
    await assertEpisodeExistsForMark(
      parsed.showId,
      parsed.seasonNumber,
      parsed.episodeNumber,
      context,
    );
    const created = await insertEpisodeProgressOnce({
      userId: user.id,
      showId: parsed.showId,
      seasonNumber: parsed.seasonNumber,
      episodeNumber: parsed.episodeNumber,
      watchedAt: now,
    });
    // Single-episode marks are deliberate watch moments: they log by default
    // (createLog omitted or true); older clients that never sent the flag get
    // diary entries too, which is the product intent. The diary entry and the
    // status re-resolve run side by side; follower fan-out is deferred past
    // the response.
    await Promise.all([
      (parsed.createLog ?? true) && created
        ? createEpisodeWatchLog({
            userId: user.id,
            showId: parsed.showId,
            seasonNumber: parsed.seasonNumber,
            episodeNumber: parsed.episodeNumber,
            episodeTitle: parsed.episodeTitle,
            watchedAt: now,
            fanOutToFeeds: true,
          })
        : Promise.resolve(null),
      syncWatchStateAfterEpisodeChange(user.id, parsed.showId, now, "marked", context),
    ]);
    return true;
  },
  "episodeProgress:markEpisodeWatched": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ showId: z.string(), seasonNumber: z.number(), episodeNumber: z.number(), episodeTitle: z.string().optional(), createLog: z.boolean().optional() }).parse(args ?? {});
    const now = Date.now();
    // The show and its slim details load once and feed both the existence
    // check and the status re-resolve (this used to re-read them per step).
    const context = await loadShowMetadataContext(parsed.showId);
    await assertEpisodeExistsForMark(
      parsed.showId,
      parsed.seasonNumber,
      parsed.episodeNumber,
      context,
    );
    const created = await insertEpisodeProgressOnce({
      userId: user.id,
      showId: parsed.showId,
      seasonNumber: parsed.seasonNumber,
      episodeNumber: parsed.episodeNumber,
      watchedAt: now,
    });
    // The diary entry and the status re-resolve don't read each other, so
    // they run side by side; follower fan-out is deferred past the response.
    await Promise.all([
      (parsed.createLog ?? true) && created
        ? createEpisodeWatchLog({
            userId: user.id,
            showId: parsed.showId,
            seasonNumber: parsed.seasonNumber,
            episodeNumber: parsed.episodeNumber,
            episodeTitle: parsed.episodeTitle,
            watchedAt: now,
            fanOutToFeeds: true,
          })
        : Promise.resolve(null),
      syncWatchStateAfterEpisodeChange(user.id, parsed.showId, now, "marked", context),
    ]);
    return true;
  },
  "episodeProgress:markWatchedUpTo": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        showId: z.string(),
        seasonNumber: z.number().int().min(1),
        episodeNumber: z.number().int().min(1),
        episodeTitle: z.string().optional(),
      })
      .parse(args ?? {});
    const now = Date.now();
    // Show metadata and current progress in one round trip; both feed the
    // existence check, the backfill and the status re-resolve below.
    const [contextRows, existingProgress] = await db.batch([
      selectShowMetadataContextRows(parsed.showId),
      selectEpisodeProgressPositions(user.id, parsed.showId),
    ]);
    const context = showMetadataContextFromRows(contextRows);
    await assertEpisodeExistsForMark(
      parsed.showId,
      parsed.seasonNumber,
      parsed.episodeNumber,
      context,
    );
    // Everything released up to and including the target: logged like other
    // bulk catch-ups (diary yes, feed fan-out no).
    const backfill = await backfillReleasedEpisodes(user.id, parsed.showId, now, {
      upTo: { seasonNumber: parsed.seasonNumber, episodeNumber: parsed.episodeNumber },
      context,
      existingProgress,
    });
    // A just-aired target can sit past a stale released frontier (the release
    // event proved it exists above) — make sure the tapped episode itself
    // always lands. This stays after the backfill on purpose: run side by
    // side, both could log the same episode.
    const createdTarget = await insertEpisodeProgressOnce({
      userId: user.id,
      showId: parsed.showId,
      seasonNumber: parsed.seasonNumber,
      episodeNumber: parsed.episodeNumber,
      watchedAt: now,
    });
    await Promise.all([
      createdTarget
        ? createEpisodeWatchLog({
            userId: user.id,
            showId: parsed.showId,
            seasonNumber: parsed.seasonNumber,
            episodeNumber: parsed.episodeNumber,
            episodeTitle: parsed.episodeTitle,
            watchedAt: now,
            fanOutToFeeds: false,
          })
        : Promise.resolve(null),
      syncWatchStateAfterEpisodeChange(user.id, parsed.showId, now, "marked", context),
    ]);
    return { marked: backfill.marked + (createdTarget ? 1 : 0) };
  },
  "episodeProgress:markSeasonWatched": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ showId: z.string(), seasonNumber: z.number(), episodes: z.array(z.object({ episodeNumber: z.number(), title: z.string().optional() })), createLog: z.boolean().optional() }).parse(args ?? {});
    const now = Date.now();
    // Bulk marks silently skip episodes the metadata can't confirm rather
    // than failing the whole season. The metadata loads once and also feeds
    // the status re-resolve at the end.
    const context = await loadShowMetadataContext(parsed.showId);
    const seasonSummaries = await readShowSeasonSummaries(parsed.showId, context);
    const markableEpisodes = seasonSummaries
      ? parsed.episodes.filter((episode) =>
          isEpisodeVerified(
            { seasonNumber: parsed.seasonNumber, episodeNumber: episode.episodeNumber },
            seasonSummaries,
          ),
        )
      : parsed.episodes;
    // One batched round trip instead of 1-2 serial inserts per episode (a
    // 22-episode season used to cost up to 44 D1 round trips behind one tap).
    // RETURNING tells us which rows were actually created so the diary only
    // logs new marks. Bulk marks default to createLog=false so status-change
    // backfills and older clients stay out of the diary; the explicit season
    // button opts in. Never fan out to feeds here — one tap must not post an
    // item per episode to every follower.
    const progressInsertStatements = chunkForSqlParams(markableEpisodes, 6, 80).map((chunk) =>
      db
        .insert(episodeProgress)
        .values(
          chunk.map((episode) => ({
            id: createId("episode"),
            userId: user.id,
            showId: parsed.showId,
            seasonNumber: parsed.seasonNumber,
            episodeNumber: episode.episodeNumber,
            watchedAt: now,
          })),
        )
        .onConflictDoNothing({
          target: [
            episodeProgress.userId,
            episodeProgress.showId,
            episodeProgress.seasonNumber,
            episodeProgress.episodeNumber,
          ],
        })
        .returning({ episodeNumber: episodeProgress.episodeNumber }),
    );
    const insertResults =
      progressInsertStatements.length > 0
        ? await db.batch(
            progressInsertStatements as [
              (typeof progressInsertStatements)[number],
              ...(typeof progressInsertStatements)[number][],
            ],
          )
        : [];
    const createdEpisodeNumbers = new Set(
      insertResults.flat().map((row) => row.episodeNumber),
    );
    const loggableEpisodes =
      parsed.createLog === true
        ? markableEpisodes.filter((episode) => createdEpisodeNumbers.has(episode.episodeNumber))
        : [];
    const logStatements = chunkForSqlParams(loggableEpisodes, 8, 80).map((chunk) =>
      db.insert(watchLogs).values(
        chunk.map((episode) => ({
          id: createId("log"),
          userId: user.id,
          showId: parsed.showId,
          watchedAt: now,
          note: null,
          seasonNumber: parsed.seasonNumber,
          episodeNumber: episode.episodeNumber,
          episodeTitle: episode.title ?? null,
          createdAt: now,
        })),
      ),
    );
    // The diary rows and the status re-resolve don't read each other.
    await Promise.all([
      logStatements.length > 0
        ? db.batch(
            logStatements as [
              (typeof logStatements)[number],
              ...(typeof logStatements)[number][],
            ],
          )
        : Promise.resolve(null),
      syncWatchStateAfterEpisodeChange(user.id, parsed.showId, now, "marked", context),
    ]);
    return { success: true };
  },
  "episodeProgress:unmarkSeasonWatched": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ showId: z.string(), seasonNumber: z.number() }).parse(args ?? {});
    const now = Date.now();
    // Progress delete, plain-log delete and the metadata read share one
    // round trip; the feed cleanup and the status re-resolve then run side
    // by side.
    const [, deletedLogs, contextRows] = await db.batch([
      db
        .delete(episodeProgress)
        .where(
          and(
            eq(episodeProgress.userId, user.id),
            eq(episodeProgress.showId, parsed.showId),
            eq(episodeProgress.seasonNumber, parsed.seasonNumber),
          ),
        ),
      deletePlainEpisodeWatchLogsStatement({
        userId: user.id,
        showId: parsed.showId,
        seasonNumber: parsed.seasonNumber,
      }),
      selectShowMetadataContextRows(parsed.showId),
    ]);
    const context = showMetadataContextFromRows(contextRows);
    await Promise.all([
      deleteFeedItemsForWatchLogs(deletedLogs.map((row) => row.id)),
      syncWatchStateAfterEpisodeChange(user.id, parsed.showId, now, "unmarked", context),
    ]);
    return { success: true };
  },
  "reports:create": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        targetType: z.enum(["review", "log", "list", "user", "comment"]),
        targetId: z.string().min(1),
        reason: z.string().optional(),
      })
      .parse(args ?? {});
    const id = createId("report");
    await db.insert(reports).values({ id, reporterId: user.id, targetType: parsed.targetType, targetId: parsed.targetId, reason: parsed.reason ?? null, createdAt: Date.now(), status: "open", resolvedAt: null, resolvedBy: null, action: null });
    return id;
  },
  "reports:resolve": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    if (!user.isAdmin) throw new ApiError(403, "forbidden", "Admin access required");
    const parsed = z.object({ reportId: z.string(), action: z.enum(["dismiss", "delete"]) }).parse(args ?? {});
    const reportRows = await db.select().from(reports).where(eq(reports.id, parsed.reportId)).limit(1);
    if (!reportRows[0]) {
      throw new ApiError(404, "report_not_found", "Report not found");
    }
    if (parsed.action === "delete") {
      await deleteReportedContent(reportRows[0].targetType, reportRows[0].targetId);
    }
    await db.update(reports).set({ status: "resolved", resolvedAt: Date.now(), resolvedBy: user.id, action: parsed.action }).where(eq(reports.id, parsed.reportId));
    return { success: true };
  },
  "notifications:registerPushToken": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        token: z.string().min(1).max(200),
        platform: z.enum(pushPlatformValues),
        timezone: z.string().max(64).optional(),
      })
      .parse(args ?? {});
    if (!/^Expo(nent)?PushToken\[.+\]$/.test(parsed.token)) {
      throw new ApiError(400, "invalid_push_token", "Not a valid Expo push token");
    }
    const now = Date.now();
    // A device that signs into another account moves its token row over so
    // pushes never reach the previous user.
    await db
      .insert(pushTokens)
      .values({
        id: createId("pushtoken"),
        userId: user.id,
        token: parsed.token,
        platform: parsed.platform,
        timezone: parsed.timezone ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [pushTokens.token],
        set: {
          userId: user.id,
          platform: parsed.platform,
          timezone: parsed.timezone ?? null,
          updatedAt: now,
        },
      });
    return { success: true };
  },
  "notifications:unregisterPushToken": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ token: z.string().min(1).max(200) }).parse(args ?? {});
    await db
      .delete(pushTokens)
      .where(and(eq(pushTokens.token, parsed.token), eq(pushTokens.userId, user.id)));
    return { success: true };
  },
  "notifications:markRead": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    // `notificationIds` marks a grouped inbox row ("Ana and 3 others liked…")
    // in one round trip; `notificationId` stays for older builds.
    const parsed = z
      .object({
        notificationId: z.string().min(1).optional(),
        notificationIds: z.array(z.string().min(1)).max(100).optional(),
      })
      .parse(args ?? {});
    const ids = Array.from(
      new Set([
        ...(parsed.notificationId ? [parsed.notificationId] : []),
        ...(parsed.notificationIds ?? []),
      ]),
    );
    if (ids.length === 0) return { success: true };
    await db
      .update(notifications)
      .set({ readAt: Date.now() })
      .where(
        and(
          inArray(notifications.id, ids),
          eq(notifications.userId, user.id),
          isNull(notifications.readAt),
        ),
      );
    return { success: true };
  },
  "notifications:markUnread": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({ notificationIds: z.array(z.string().min(1)).min(1).max(100) })
      .parse(args ?? {});
    await db
      .update(notifications)
      .set({ readAt: null })
      .where(
        and(inArray(notifications.id, parsed.notificationIds), eq(notifications.userId, user.id)),
      );
    return { success: true };
  },
  "notifications:remove": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({ notificationIds: z.array(z.string().min(1)).min(1).max(100) })
      .parse(args ?? {});
    await db
      .delete(notifications)
      .where(
        and(inArray(notifications.id, parsed.notificationIds), eq(notifications.userId, user.id)),
      );
    return { success: true };
  },
  "notifications:markAllRead": async ({ req }) => {
    const user = await requireAuthUser(req);
    await db
      .update(notifications)
      .set({ readAt: Date.now() })
      .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)));
    return { success: true };
  },
  "notifications:updatePreferences": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    // Unknown keys are ignored by the merge, so a loose record is safe here.
    const parsed = z
      .object({
        preferences: z.record(z.string(), z.boolean()),
        // Pro: custom digest hour (0-23); null resets to the 17:00 default.
        digestHour: z.number().int().min(0).max(23).nullable().optional(),
      })
      .parse(args ?? {});
    if (typeof parsed.digestHour === "number") {
      requirePro(user);
    }
    const merged = mergeNotificationPreferences(user.notificationPreferences, {
      ...parsed.preferences,
      ...(parsed.digestHour !== undefined ? { digestHour: parsed.digestHour } : {}),
    });
    await db.update(users).set({ notificationPreferences: merged }).where(eq(users.id, user.id));
    return {
      ...resolveNotificationPreferences(merged),
      digestHour: resolveDigestHour(merged, userHasPro(user)),
    };
  },
  // Pro per-show notification mutes. Muting requires Pro; un-muting is
  // always allowed so lapsed subscribers can undo their own silence.
  "notifications:muteShow": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    requirePro(user);
    const parsed = z.object({ showId: z.string().min(1) }).parse(args ?? {});
    await db
      .insert(showNotificationMutes)
      .values({
        id: createId("mute"),
        userId: user.id,
        showId: parsed.showId,
        createdAt: Date.now(),
      })
      .onConflictDoNothing();
    return { muted: true };
  },
  "notifications:unmuteShow": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ showId: z.string().min(1) }).parse(args ?? {});
    await db
      .delete(showNotificationMutes)
      .where(
        and(
          eq(showNotificationMutes.userId, user.id),
          eq(showNotificationMutes.showId, parsed.showId),
        ),
      );
    return { muted: false };
  },
};

export const actionHandlers: Record<string, RpcHandler> = {
  "phone:startVerification": async ({ args, req }) => {
    const parsed = z.object({ phone: z.string() }).parse(args ?? {});
    const normalizedPhone = normalizePhoneNumber(parsed.phone);
    if (!normalizedPhone) {
      throw new ApiError(400, "invalid_phone", "Enter a valid phone number");
    }
    if (matchesAppReviewBypass(normalizedPhone)) {
      return { ok: true, phone: normalizedPhone };
    }
    await enforceRateLimit(rateLimitKey("phone-verification", normalizedPhone), 5, 10 * 60 * 1000);
    await enforceRateLimit(clientRateLimitKey(req, "phone-verification-ip"), 20, 10 * 60 * 1000);
    await sendPhoneVerificationCode(normalizedPhone);
    const now = Date.now();
    await db.insert(phoneVerificationRequests).values({
      id: createId("verifyreq"),
      phoneHash: hashPhoneNumber(normalizedPhone),
      requestedAt: now,
      expiresAt: now + 10 * 60 * 1000,
      completedAt: null,
    });
    return { ok: true, phone: normalizedPhone };
  },
  // One-time phone verification for an already-signed-in user (the optional
  // "find your friends" onboarding step) — attaches the hash used for
  // contact matching without making phone a login method.
  "phone:attachVerified": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ phone: z.string(), code: z.string().min(1) }).parse(args ?? {});
    const normalizedPhone = normalizePhoneNumber(parsed.phone);
    if (!normalizedPhone) {
      throw new ApiError(400, "invalid_phone", "Enter a valid phone number");
    }

    const usingAppReviewBypass = matchesAppReviewBypass(normalizedPhone, parsed.code.trim());
    if (!usingAppReviewBypass) {
      await enforceRateLimit(rateLimitKey("phone-verify", normalizedPhone), 10, 10 * 60 * 1000);
      await enforceRateLimit(clientRateLimitKey(req, "phone-verify-ip"), 30, 10 * 60 * 1000);
    }

    const verified =
      usingAppReviewBypass ||
      (await verifyPhoneVerificationCode(normalizedPhone, parsed.code));
    if (!verified) {
      throw new ApiError(
        401,
        "invalid_verification_code",
        "That code was invalid or expired. Request a new code and try again.",
      );
    }

    const now = Date.now();
    const phoneHash = hashPhoneNumber(normalizedPhone);
    await db
      .update(phoneVerificationRequests)
      .set({ completedAt: now })
      .where(
        and(
          eq(phoneVerificationRequests.phoneHash, phoneHash),
          isNull(phoneVerificationRequests.completedAt),
          gte(phoneVerificationRequests.expiresAt, now),
        ),
      );

    const conflictRows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.phoneHash, phoneHash))
      .limit(1);
    if (conflictRows[0] && conflictRows[0].id !== user.id) {
      throw new ApiError(
        409,
        "phone_in_use",
        "That number already belongs to another Plotlist account. Sign in with your phone number instead to keep that account's history.",
      );
    }

    await db
      .update(users)
      .set({ phoneHash, phoneVerificationTime: now })
      .where(eq(users.id, user.id));
    await ensurePhoneIdentity(user.id, phoneHash);

    // Friends who synced their contacts before this user attached a number
    // learn about them now, not whenever they happen to resync.
    try {
      await linkJoinedUserToContacts({ ...user, phoneHash });
    } catch (error) {
      console.warn("[contacts] linking attached phone to contact books failed", error);
    }

    return { ok: true };
  },
  "contacts:syncSnapshot": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = syncContactsArgs.parse(args ?? {});
    await enforceRateLimit(rateLimitKey("contacts-sync", user.id), 6, 10 * 60 * 1000);
    return await syncContactSnapshot(user.id, parsed.entries);
  },
  "shows:searchCatalog": async ({ args }) => {
    const parsed = searchTextArgs.parse(args ?? {});
    return await searchCatalog(parsed.text, Math.min(parsed.limit ?? 20, 50));
  },
  "shows:getTmdbList": async ({ args }) => {
    const parsed = catalogListArgs.parse(args ?? {});
    let stale = false;
    const rows = await getTmdbList(parsed.category, Math.min(parsed.limit ?? 20, 50), parsed.page ?? 1,
      () => { stale = true; });
    return stale ? skipRpcEdgeCache(rows) : rows;
  },
  "shows:getSearchDiscover": async ({ args }) => getSearchDiscover(args),
  "shows:getHomeCatalog": async () => {
    return await getHomeCatalog();
  },
  "shows:ingestFromCatalog": async ({ args }) => {
    return upsertShowFromCatalog(args ?? {});
  },
  "shows:getExtendedDetails": async ({ args }) => {
    const showId = z.object({ showId: z.string() }).parse(args ?? {}).showId;
    const row = await readShowWithDetails(showId);
    if (!row) return null;
    const { show, cached: cachedRow } = row;
    if (cachedRow) {
      // Stale-while-revalidate: an expired payload is still the show page;
      // the TMDB refetch (and its cache/backfill writes) ride the
      // background scope instead of gating the response.
      if (cachedRow.expiresAt <= Date.now() && show.externalSource === "tmdb") {
        deferBackgroundWork(
          fetchAndCacheShowDetails(show, cachedRow),
          `show details refresh ${show.externalId}`,
        );
      }
      return projectExtendedDetailsForClient(normalizeTmdbShowDetails(cachedRow.payload));
    }
    if (show.externalSource !== "tmdb") {
      return null;
    }
    return projectExtendedDetailsForClient(await fetchAndCacheShowDetails(show));
  },
  "people:getDetails": async ({ args }) => {
    const parsed = z.object({ personId: z.number().int().positive() }).parse(args ?? {});
    const payload = (await fetchPersonPayload(parsed.personId)) as any;
    if (!payload?.id) return null;
    const [castCredits, crewCredits] = await Promise.all([
      resolvePersonCredits(mergeTvCredits(payload.tv_credits?.cast)),
      resolvePersonCredits(mergeTvCredits(payload.tv_credits?.crew)),
    ]);
    return {
      id: payload.id,
      name: payload.name ?? "",
      profilePath: tmdbImageUrl(payload.profile_path, "w342"),
      biography: typeof payload.biography === "string" ? payload.biography : "",
      birthday: payload.birthday ?? null,
      deathday: payload.deathday ?? null,
      placeOfBirth: payload.place_of_birth ?? null,
      knownForDepartment: payload.known_for_department ?? null,
      castCredits,
      crewCredits,
    };
  },
  "shows:getSeasonDetails": async ({ args }) => {
    const parsed = z.object({ showId: z.string(), seasonNumber: z.number() }).parse(args ?? {});
    // One indexed lookup on a warm guide. Don't pull the full show row or
    // transfer expired detail payloads we cannot use.
    const [show] = await db
      .select({ externalId: shows.externalId, cached: tmdbSeasonCache.payload })
      .from(shows)
      .leftJoin(tmdbSeasonCache, and(
        eq(tmdbSeasonCache.externalSource, shows.externalSource),
        eq(tmdbSeasonCache.externalId, shows.externalId),
        eq(tmdbSeasonCache.seasonNumber, parsed.seasonNumber),
        gt(tmdbSeasonCache.expiresAt, Date.now()),
      ))
      .where(and(eq(shows.id, parsed.showId), eq(shows.externalSource, "tmdb")))
      .limit(1);
    if (!show) return null;
    const cached = show.cached as CachedSeasonPayload | null;
    if (Array.isArray(cached?.episodes) && (cached.version ?? 1) >= SEASON_CACHE_PAYLOAD_VERSION) {
      return seasonDetailsFromCachedPayload(cached);
    }
    const payload = normalizeTmdbSeasonDetails(
      await tmdb(`/tv/${show.externalId}/season/${parsed.seasonNumber}`),
    );
    // Write-through: keep the up-next season cache warm from the episode
    // guide so the continue rail has metadata without its own TMDB call.
    const slim = slimSeasonPayload(payload);
    if (slim) {
      deferBackgroundWork(
        upsertSeasonCacheEntry(show.externalId, slim),
        "episode guide cache refresh",
      );
    }
    return payload;
  },
  "shows:getImdbRatings": async ({ args }) => {
    const parsed = z
      .object({ showId: z.string(), seasonNumbers: z.array(z.number()).optional() })
      .parse(args ?? {});
    // Without an OMDb key the feature is off; skip the external-ids lookup too.
    if (!process.env.OMDB_API_KEY) return null;
    // Show + cached external_ids in one slim read; no full payload crosses
    // the wire and the id write-back never blocks the rating fetch.
    const context = await loadShowMetadataContext(parsed.showId);
    if (!context.show) return null;
    const imdbId = await ensureShowImdbId(context);
    if (!imdbId) return null;
    return await getImdbRatings(imdbId, parsed.seasonNumbers ?? []);
  },
  "embeddings:saveViewerTastePreferences": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z.object({ favoriteShowIds: z.array(z.string()), favoriteThemes: z.array(z.string()) }).parse(args ?? {});
    const existing = await db.select().from(userTastePreferences).where(eq(userTastePreferences.userId, user.id)).limit(1);
    const now = Date.now();
    if (existing[0]) {
      await db.update(userTastePreferences).set({ favoriteShowIds: parsed.favoriteShowIds, favoriteThemes: parsed.favoriteThemes, updatedAt: now }).where(eq(userTastePreferences.id, existing[0].id));
      return existing[0].id;
    }
    const id = createId("tastepref");
    await db.insert(userTastePreferences).values({ id, userId: user.id, favoriteShowIds: parsed.favoriteShowIds, favoriteThemes: parsed.favoriteThemes, createdAt: now, updatedAt: now });
    return id;
  },
  "embeddings:getPersonalizedRecommendations": async ({ args, req }) => {
    const parsed = homeRecommendationsArgs.parse(args ?? {});
    const limit = Math.min(parsed.limit ?? 10, 50);
    const limitPerRail = parsed.limitPerRail && Math.min(parsed.limitPerRail, 20);
    const user = await getOptionalAuthUser(req);
    // Share the same request-local history with the fallback. An empty
    // vector neighborhood must not trigger a second scan of the diary.
    const history = user ? gatherSignals(user.id) : undefined;
    const recommendations = await getHomeRecommendationsV2(user?.id, limit, limitPerRail, history)
      .catch((error) => {
        console.warn("[recs] personalized vector path failed; using fallback", error);
        return null;
      });
    const forYou = recommendations?.forYou
      ? projectHomeRailRankedItems(recommendations.forYou)
      : await fallbackHomeRecommendations(history, limit, parsed.utcOffsetMinutes);
    // Only opted-in clients expect an envelope. Older builds expect an array.
    if (!limitPerRail) return forYou;
    const rails = (recommendations?.rails ?? []).slice(0, 2).map((rail) => ({
      ...rail,
      items: projectHomeRailRankedItems(rail.items),
    }));
    return { forYou, rails };
  },
  "embeddings:getHomeRecommendationRails": async ({ args, req }) => {
    const parsed = z.object({ limitPerRail: z.number().optional() }).parse(args ?? {});
    const limit = Math.min(parsed.limitPerRail ?? 10, 20);
    const user = await getOptionalAuthUser(req);
    // Facet rails only. The client renders For You from
    // embeddings:getPersonalizedRecommendations and has kept only "facet:"
    // rails from this RPC since it first called it, so there is no heuristic
    // "for_you" fallback any more: no taste profile means no rails.
    try {
      const vectorRails = await getHomeRecommendationRailsV2(user?.id, limit);
      return (vectorRails ?? []).map((rail) => ({
        ...rail,
        items: projectHomeRailRankedItems(rail.items),
      }));
    } catch (error) {
      console.warn("[recs] rails vector path failed", error);
      return [];
    }
  },
  "embeddings:getSimilarTasteUsers": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = optionalLimitArgs.parse(args ?? {});
    const limit = Math.min(parsed.limit ?? 10, 30);
    const previews = await getSimilarTasteUserPreviews(user.id, Math.min(30, limit * 2));
    try {
      // Rank the shortlist before trimming. Compare all warm profiles in
      // one read and bound cold builds independently of the requested size.
      const percents = await computeTasteMatchPercentsForViewer(user.id, previews.map((p) => p.user._id));
      return previews.map((preview) => {
        const percent = percents.get(preview.user._id);
        const score = Math.log1p(preview.sharedShowCount) * 0.65 +
          Math.min(4, preview.sharedGenreCount) * 0.14 + ((percent ?? 50) - 50) / 50;
        return { preview: { ...preview, tasteMatchPercent: percent }, score };
      }).sort((a, b) => b.score - a.score).slice(0, limit).map((item) => item.preview);
    } catch (error) {
      console.warn("[recs] similar-taste percent enrichment failed", error);
      return previews.slice(0, limit);
    }
  },
  "embeddings:getListsFromSimilarTasteUsers": async ({ args, req }) => {
    const viewer = await getOptionalAuthUser(req);
    const parsed = optionalLimitArgs.parse(args ?? {});
    const limit = Math.min(parsed.limit ?? 10, 30);
    // Authored content: lists by anyone with a block in either direction
    // relative to the viewer never surface. Over-fetch so the block filter
    // doesn't shorten the page for everyone else.
    const candidateRows = await db
      .select()
      .from(lists)
      .where(eq(lists.isPublic, true))
      .orderBy(desc(lists.updatedAt))
      .limit(limit + 20);
    const rows = await filterRowsByBlockedAuthors(viewer?.id ?? null, candidateRows, (row) => row.ownerId);
    const ownerIds = Array.from(new Set(rows.map((list) => list.ownerId)));
    const ownerRows = ownerIds.length
      ? await db.select().from(users).where(inArray(users.id, ownerIds))
      : [];
    const ownersById = new Map(ownerRows.map((owner) => [owner.id, toClientUser(owner)]));
    // Blocked authors have already been removed. Resolve approval for all
    // private accounts together, without a profile query per list.
    const approved = viewer && ownerIds.length
      ? await db.select({ id: follows.followeeId }).from(follows)
          .where(and(eq(follows.followerId, viewer.id), inArray(follows.followeeId, ownerIds)))
      : [];
    const following = new Set(approved.map((row) => row.id));
    const context = (id: string) => ({
      isOwnProfile: viewer?.id === id,
      viewerFollowsProfile: following.has(id),
    });
    const visibleOwners = new Set(ownerRows
      .filter((owner) => canViewPrivateProfileContent(owner.isPrivate, context(owner.id)))
      .map((owner) => owner.id));
    const comparable = ownerRows.filter((owner) => visibleOwners.has(owner.id) &&
      canViewTasteHistory(owner.profileVisibility, context(owner.id)));
    const percents = viewer
      ? await computeTasteMatchPercentsForViewer(viewer.id, comparable.map((owner) => owner.id), 0)
          .catch(() => new Map<string, number>())
      : new Map<string, number>();
    const ranked = rows.filter((list) => visibleOwners.has(list.ownerId)).map((list, index) => ({
      list, score: 1 / (1 + index / 10) + ((percents.get(list.ownerId) ?? 50) - 50) / 100,
    })).sort((a, b) => b.score - a.score).slice(0, limit);

    return ranked.map(({ list }) => {
      const owner = ownersById.get(list.ownerId) ?? null;
      return {
        ...listToDoc(list),
        owner,
        ownerName: owner?.displayName ?? owner?.name ?? owner?.username ?? null,
      };
    });
  },
  "embeddings:getSmartLists": async ({ args }) => {
    const parsed = z.object({ limitPerList: z.number().int().positive().optional() }).parse(args ?? {});
    const limit = Math.min(parsed.limitPerList ?? 10, 20);
    try {
      const facetLists = await getSmartListsV2(limit);
      if (facetLists && facetLists.length > 0) {
        return facetLists;
      }
    } catch (error) {
      console.warn("[recs] smart-lists vector path failed; using fallback", error);
    }
    const rows = await db
      .select()
      .from(shows)
      .orderBy(desc(shows.tmdbPopularity), desc(shows.tmdbVoteCount), desc(shows.updatedAt))
      .limit(Math.max(limit * 6, 80));
    return [
      {
        key: "quality_trending",
        title: "Relevant right now",
        items: rankHomeShows(rows.map(showToDoc).filter(Boolean), {
          diversityStrength: 0.2,
          limit,
        }),
      },
    ];
  },
  "embeddings:getSimilarShows": async ({ args }) => {
    const parsed = optionalLimitArgs.extend({ showId: z.string().min(1).max(128) }).parse(args ?? {});
    const limit = Math.min(parsed.limit ?? 10, 20);
    const sourceRows = await db.select().from(shows).where(eq(shows.id, parsed.showId)).limit(1);
    const source = sourceRows[0];
    if (!source || source.externalSource !== "tmdb") {
      return [];
    }

    // Vector path first (recs v2): ANN neighbors blended with TMDB co-watch.
    // Falls through to the TMDB-recommendations path for un-embedded shows.
    const vectorSimilar = await getSimilarShowsV2(source, limit).catch((error) => {
      console.warn("[recs] similar-shows vector path failed; using fallback", error);
      return null;
    }) ?? [];
    if (vectorSimilar.length >= limit) return vectorSimilar;

    const cachedRows = await db
      .select()
      .from(tmdbDetailsCache)
      .where(
        and(
          eq(tmdbDetailsCache.externalSource, "tmdb"),
          eq(tmdbDetailsCache.externalId, source.externalId),
        ),
      )
      .limit(1);
    const cachedPayload = cachedRows[0]?.payload as any;
    const sourceGenres: Array<{ id: number; name: string }> = Array.isArray(cachedPayload?.genres)
      ? cachedPayload.genres
      : [];

    let candidates: any[] = Array.isArray(cachedPayload?.recommendations?.results)
      ? cachedPayload.recommendations.results
      : [];
    if (Array.isArray(cachedPayload?.similar?.results)) candidates = [...candidates, ...cachedPayload.similar.results];
    if (candidates.length === 0 && vectorSimilar.length < Math.min(6, limit)) {
      try {
        const fetched = await tmdb(`/tv/${source.externalId}/recommendations`);
        candidates = Array.isArray(fetched?.results) ? fetched.results : [];
      } catch {
        candidates = [];
      }
    }
    const seenExternalIds = new Set<string>([source.externalId, ...vectorSimilar.map((item) => item.externalId)]);
    const picks: any[] = [];
    const distinct = preferEstablishedShows(
      candidates.filter((item) => item?.poster_path && item.id != null)
        .map((item) => ({ ...catalogFromTmdb(item), item })), source,
    );
    for (const { item: candidate, externalId } of distinct) {
      if (seenExternalIds.has(externalId)) continue;
      seenExternalIds.add(externalId);
      picks.push(candidate);
      if (vectorSimilar.length + picks.length >= limit) break;
    }
    if (picks.length === 0) return vectorSimilar;

    const localRows = await db
      .select()
      .from(shows)
      .where(
        and(
          eq(shows.externalSource, "tmdb"),
          inArray(shows.externalId, picks.map((candidate) => String(candidate.id))),
        ),
      );
    const localByExternalId = new Map(localRows.map((row) => [row.externalId, row]));

    // Ingest recommendations that aren't local yet so every card navigates
    // directly to a show id instead of paying an ingest round-trip on tap.
    const missing = picks.filter((candidate) => !localByExternalId.has(String(candidate.id)));
    if (missing.length > 0) {
      try {
        await upsertShowsFromCatalogBatch(missing.map(catalogFromTmdb));
        const ingestedRows = await db
          .select()
          .from(shows)
          .where(
            and(
              eq(shows.externalSource, "tmdb"),
              inArray(shows.externalId, missing.map((candidate) => String(candidate.id))),
            ),
          );
        for (const row of ingestedRows) {
          localByExternalId.set(row.externalId, row);
        }
      } catch (error) {
        console.warn("[similar-shows] Failed to ingest recommended shows.", {
          showId: source.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const supplements = picks.map((candidate) => {
      const local = localByExternalId.get(String(candidate.id));
      const genreIds: number[] = Array.isArray(candidate.genre_ids) ? candidate.genre_ids : [];
      const sharedGenres = sourceGenres
        .filter((genre) => genreIds.includes(genre.id))
        .map((genre) => genre.name)
        .slice(0, 2);
      return {
        _id: local?.id ?? `tmdb:${candidate.id}`,
        showId: local?.id,
        externalId: String(candidate.id),
        title: candidate.name ?? candidate.original_name ?? "Untitled",
        posterUrl: local?.posterUrl ?? tmdbImageUrl(candidate.poster_path, "w500"),
        voteAverage:
          typeof candidate.vote_average === "number" && candidate.vote_average > 0
            ? candidate.vote_average
            : undefined,
        overview: candidate.overview ?? null,
        sharedGenres,
        show: showToDoc(local) ?? undefined,
      };
    });
    return [...vectorSimilar, ...supplements];
  },
  "embeddings:getShowTasteSocialProof": async () => {
    return { matchingFriends: [], favoriteMatches: [], themeMatches: [] };
  },
  "embeddings:getProfileTasteExperience": async ({ args, req }) => {
    const parsed = z.object({ userId: z.string().optional() }).parse(args ?? {});
    const viewer = await getOptionalAuthUser(req);
    const targetUserId = parsed.userId ?? viewer?.id;
    const visible = targetUserId ? await getVisibleProfileAudience(viewer?.id ?? null, targetUserId) : null;
    if (!targetUserId || !visible || !canViewTasteHistory(visible.profileUser.profileVisibility, {
      isOwnProfile: visible.audience.isSelf,
      viewerFollowsProfile: visible.audience.viewerFollowsProfile,
    })) {
      return { topGenres: [], favoriteShows: [], tasteSummary: null, tasteMatch: null };
    }
    try {
      const experience = await getProfileTasteExperienceV2(viewer?.id, targetUserId);
      if (experience) {
        return experience;
      }
    } catch (error) {
      console.warn("[recs] taste experience vector path failed; using stub", error);
    }
    return { topGenres: [], favoriteShows: [], tasteSummary: null, tasteMatch: null };
  },
  // Ask Plotlist: constraint-aware personalized picks with reasons. Quota
  // and sessions are enforced inside the pipeline (Pro unlimited, free users
  // get 3 sessions/month; a session's refinements are free for 15 minutes).
  "embeddings:askPlotlist": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        text: z.string().max(400).optional(),
        chips: z
          .object({
            time: z.enum(["quick", "full", "binge"]).nullish(),
            mood: z
              .enum(["cozy", "funny", "tense", "mind_bending", "background", "surprise"])
              .nullish(),
            onMyServices: z.boolean().optional(),
          })
          .optional(),
        refinement: z.string().max(40).optional(),
        priorConstraints: askConstraintsSchema.optional(),
        sessionId: z.string().max(500).optional(),
        excludeShowIds: z.array(z.string()).max(24).optional(),
      })
      .parse(args ?? {});
    return await askPlotlist(user, parsed);
  },
  // "Where was I?" catch-up brief: spoiler-safe "previously on" up to
  // exactly the viewer's last watched episode. Quota and sessions are
  // enforced inside the pipeline (Pro unlimited, free users get 2 briefs a
  // month; re-reading the same show's brief is free for 15 minutes).
  "catchup:getBrief": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        showId: z.string().min(1),
        seasonNumber: z.number().int().min(1).max(200).optional(),
        episodeNumber: z.number().int().min(1).max(2000).optional(),
        sessionId: z.string().max(500).optional(),
      })
      .parse(args ?? {});
    return await getCatchupBrief(user, parsed);
  },
  // Blend ("For us"): shared picks for the caller + another user. Privacy
  // and quota are enforced inside the pipeline (Pro unlimited, free users
  // get 2 blends a month; re-running the same pair is free for 15 minutes).
  "blends:getBlend": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        userId: z.string().min(1),
        sessionId: z.string().max(500).optional(),
      })
      .parse(args ?? {});
    return await getBlend(user, parsed);
  },
  // Memory search: semantic search scoped to the caller's own watch history
  // ("that show with the time loop I watched last winter"). Free for
  // everyone — one embedding call, no LLM, burst-limited inside.
  "embeddings:searchMemory": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        text: z.string().min(2).max(300),
        utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
      })
      .parse(args ?? {});
    return await searchMemory(user, parsed);
  },
  // Recs v2 surfaces: free-text semantic search and facet/category browsing.
  "embeddings:searchByVibe": async ({ args, req }) => {
    const parsed = z
      .object({ query: z.string().trim().min(2).max(300), limit: z.number().int().positive().optional() })
      .parse(args ?? {});
    const limit = Math.min(parsed.limit ?? 20, 40);
    // The route serves warm results before dispatch. Only a cache miss
    // spends the client's inference budget.
    await enforceRateLimit(clientRateLimitKey(req, "vibe-search"), 30, 60000);
    const results = await vibeSearchShows(parsed.query, limit);
    return results ?? [];
  },
  "embeddings:getFacetBrowse": async () => {
    return await getFacetBrowse();
  },
  "embeddings:getFacetPreviews": async ({ args }) => {
    const parsed = z
      .object({ facetKeys: z.array(z.string().min(1).max(128)).min(1).max(40) })
      .parse(args ?? {});
    return await getFacetPreviews(parsed.facetKeys);
  },
  "embeddings:getFacetShows": async ({ args }) => {
    const parsed = z
      .object({ facetKey: z.string().min(1).max(128), limit: z.number().int().positive().optional() })
      .parse(args ?? {});
    return await getFacetShows(parsed.facetKey, Math.min(parsed.limit ?? 30, 60));
  },
  "releaseCalendar:refreshForMe": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        today: z.string().optional(),
        limit: z.number().int().positive().optional(),
      })
      .parse(args ?? {});
    return await refreshTrackedReleaseCalendarForUser(
      user.id,
      Math.min(parsed.limit ?? 25, RELEASE_CALENDAR_MAX_ITEMS),
      parsed.today,
    );
  },
  // ─── Trakt import (engine in api/_lib/trakt-import.ts) ───
  "traktImport:startDeviceAuth": async ({ req }) => {
    const user = await requireAuthUser(req);
    if (!isTraktConfigured()) {
      throw new ApiError(503, "trakt_not_configured", "Trakt import isn't available right now");
    }
    await enforceRateLimit(rateLimitKey("trakt-device-auth", user.id), 10, 60 * 60 * 1000);
    return await startTraktDeviceAuth(user.id);
  },
  "traktImport:pollDeviceAuth": async ({ req }) => {
    const user = await requireAuthUser(req);
    if (!isTraktConfigured()) {
      return { state: "none" };
    }
    return await pollTraktDeviceAuth(user.id);
  },
  "traktImport:disconnect": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await disconnectTraktAccount(user.id);
  },
  "traktImport:start": async ({ args, req }) => {
    const user = await requireAuthUser(req);
    const parsed = z
      .object({
        history: z.boolean(),
        ratings: z.boolean(),
        watchlist: z.boolean(),
      })
      .parse(args ?? {});
    await enforceRateLimit(rateLimitKey("trakt-import-start", user.id), 12, 60 * 60 * 1000);
    const job = await startTraktImportJob(user.id, parsed);
    // Run the first slice inline so the response already carries progress;
    // the client pump and the minute cron take it from here.
    await runInitialSliceForJob(job.id).catch((error) => {
      console.error("[trakt-import] initial slice failed", job.id, error);
    });
    return await getTraktImportStatus(user.id);
  },
  "traktImport:tick": async ({ req }) => {
    const user = await requireAuthUser(req);
    return await runTraktImportTickForUser(user.id);
  },
};

export async function runRpcHandler(
  kind: "query" | "mutation" | "action",
  name: string,
  input: {
    args: unknown;
    req: IncomingMessage;
  },
) {
  const handlers =
    kind === "query"
      ? queryHandlers
      : kind === "mutation"
        ? mutationHandlers
        : actionHandlers;

  const handler = Object.prototype.hasOwnProperty.call(handlers, name) ? handlers[name] : undefined;
  if (!handler) {
    throw new ApiError(501, "not_implemented", `${name} is not implemented in the SQL backend yet`);
  }

  // Handlers may speculate on the access token's user id for reads; the
  // wrapper holds every result and error until that claim is confirmed.
  return await runWithSpeculativeAuth(input.req, kind, () =>
    handler({
      args: input.args,
      req: input.req,
    }),
  );
}
