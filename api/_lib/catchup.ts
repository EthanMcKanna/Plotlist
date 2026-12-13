// "Where was I?" catch-up briefs: resolve the viewer's stop point, gather
// episode data up to exactly that episode, and have Gemini write a
// spoiler-safe "previously on". Pure windowing/prompt logic lives in
// lib/catchup.ts; this module owns data access, the global brief cache,
// quota, and session tokens (same scheme as Ask Plotlist).

import { and, eq, sql } from "drizzle-orm";

import { catchupBriefs, episodeProgress, shows, tmdbDetailsCache, users } from "../../db/schema";
import {
  buildCatchupPrompt,
  CATCHUP_BRIEF_VERSION,
  CATCHUP_DETAIL_EPISODE_COUNT,
  compareEpisodeOrder,
  mentionsLaterEpisode,
  recapRange,
  episodesUpTo,
  sanitizeCatchupBrief,
  type CatchupBrief,
  type CatchupEpisodeInput,
  type CatchupStopPoint,
} from "../../lib/catchup";
import { hmacSha256, safeEqual } from "./crypto";
import { db } from "./db";
import { getServerEnv } from "./env";
import { ApiError } from "./errors";
import { generateJson } from "./gemini";
import { createId } from "./ids";
import { userHasPro } from "./pro";
import { consumeQuota, enforceRateLimit, peekQuota, rateLimitKey } from "./rate-limit";
import {
  fetchAndCacheSeason,
  readSeasonCacheEntries,
  seasonCacheKey,
  type CachedSeasonPayload,
} from "./season-cache";
import { loadWikiEpisodeSummaries } from "./wiki-episodes";

type UserRow = typeof users.$inferSelect;

export type CatchupInput = {
  showId: string;
  seasonNumber?: number;
  episodeNumber?: number;
  sessionId?: string;
};

export type CatchupEpisodeRef = {
  seasonNumber: number;
  episodeNumber: number;
  name: string | null;
};

export type CatchupResult = {
  sessionId: string;
  remaining: number | null;
  showId: string;
  stop: CatchupEpisodeRef;
  nextEpisode: CatchupEpisodeRef | null;
  brief: CatchupBrief;
  source: "recap" | "synopsis";
};

// ── Sessions + quota ────────────────────────────────────────────────────────
// A session covers re-reads of the same show's brief for 15 minutes, so a
// remounted sheet never double-charges a free user. Same stateless HMAC
// token scheme as Ask Plotlist, scoped to the show.

const CATCHUP_SESSION_TTL_MS = 15 * 60 * 1000;
export const CATCHUP_FREE_BRIEFS_PER_MONTH = 2;
const CATCHUP_QUOTA_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;

// The most seasons we'll fetch from TMDB inline on a cache miss. Seasons
// closest to the stop point win — they carry the recap's detail windows.
const MAX_INLINE_SEASON_FETCHES = 8;

// Briefs are globally cached per (show, episode, version), so generations
// are rare and shared across the whole userbase — worth the full flash tier
// over the lite default for noticeably better synthesis.
const CATCHUP_GENERATION_MODEL = "gemini-3.5-flash";

type CatchupSessionTokenPayload = {
  userId: string;
  showId: string;
  purpose: "catchup-session";
  exp: number;
};

function signPayload(encodedPayload: string) {
  return hmacSha256(encodedPayload, getServerEnv().JWT_SECRET);
}

export function createCatchupSessionToken(
  userId: string,
  showId: string,
  now = Date.now(),
) {
  const payload: CatchupSessionTokenPayload = {
    userId,
    showId,
    purpose: "catchup-session",
    exp: now + CATCHUP_SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return `${encodedPayload}.${signPayload(encodedPayload)}`;
}

export function verifyCatchupSessionToken(
  token: string | undefined,
  userId: string,
  showId: string,
  now = Date.now(),
): boolean {
  if (!token) return false;
  const [encodedPayload, signature] = token.split(".");
  if (!encodedPayload || !signature) return false;
  if (!safeEqual(signature, signPayload(encodedPayload))) return false;
  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as CatchupSessionTokenPayload;
    return (
      payload.purpose === "catchup-session" &&
      payload.userId === userId &&
      payload.showId === showId &&
      typeof payload.exp === "number" &&
      payload.exp > now
    );
  } catch {
    return false;
  }
}

export function catchupQuotaKey(userId: string) {
  return rateLimitKey("catchup", userId);
}

// ── Episode data ────────────────────────────────────────────────────────────

async function resolveStopPoint(
  userId: string,
  showId: string,
  input: CatchupInput,
  externalId: string,
): Promise<CatchupStopPoint> {
  const selected = input.seasonNumber != null || input.episodeNumber != null;
  if (selected && (input.seasonNumber == null || input.episodeNumber == null)) {
    throw new ApiError(400, "catchup_not_watched", "Choose an episode you have marked watched.");
  }
  const rows = await db
    .select({
      seasonNumber: episodeProgress.seasonNumber,
      episodeNumber: episodeProgress.episodeNumber,
    })
    .from(episodeProgress)
    .where(and(
      eq(episodeProgress.userId, userId), eq(episodeProgress.showId, showId),
      input.seasonNumber != null ? eq(episodeProgress.seasonNumber, input.seasonNumber) : undefined,
      input.episodeNumber != null ? eq(episodeProgress.episodeNumber, input.episodeNumber) : undefined,
    ));
  if (selected) {
    if (!rows.length) throw new ApiError(400, "catchup_not_watched", "Choose an episode you have marked watched.");
    return rows[0];
  }
  const counts = new Map<number, number>();
  if (rows.some(r => r.seasonNumber > 1)) {
    const [details] = await db.select({
      seasons: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.seasons')`,
    }).from(tmdbDetailsCache).where(and(
      eq(tmdbDetailsCache.externalSource, "tmdb"), eq(tmdbDetailsCache.externalId, externalId),
    )).limit(1);
    const seasons = JSON.parse(details?.seasons ?? "[]");
    if (Array.isArray(seasons)) for (const season of seasons) {
      if (season) counts.set(season.season_number ?? season.seasonNumber, season.episode_count ?? season.episodeCount);
    }
  }
  const { stops, through } = recapRange(rows, counts);
  if (through < 0) throw new ApiError(400, "catchup_no_progress", "Select a watched episode to set the end of your recap.");
  return stops[through];
}

// Season payloads for seasons 1..stop (+ the next season, best-effort, for
// the "pick up with…" pointer). Stale cache entries are fine — past episodes
// don't change — so only missing seasons are fetched, capped and prioritized
// nearest the stop point.
//
// On cache hits, read just the stop season and a possible next season.
// Only the stop season can trigger an upstream request.
async function loadSeasonPayloads(
  externalId: string,
  stop: CatchupStopPoint,
  options: { refsOnly?: boolean } = {},
): Promise<Map<number, CachedSeasonPayload>> {
  const wanted: number[] = [];
  for (let season = options.refsOnly ? stop.seasonNumber : 1; season <= stop.seasonNumber + 1; season += 1) {
    wanted.push(season);
  }
  const entries = await readSeasonCacheEntries(
    wanted.map((seasonNumber) => ({ externalId, seasonNumber })),
  );
  const bySeason = new Map<number, CachedSeasonPayload>();
  for (const seasonNumber of wanted) {
    const entry = entries.get(seasonCacheKey(externalId, seasonNumber));
    if (entry) bySeason.set(seasonNumber, entry.payload);
  }

  const missing = wanted
    .filter(
      (seasonNumber) =>
        !bySeason.has(seasonNumber) &&
        seasonNumber <= stop.seasonNumber &&
        (!options.refsOnly || seasonNumber === stop.seasonNumber),
    )
    .sort((left, right) => right - left)
    .slice(0, MAX_INLINE_SEASON_FETCHES);
  // Independent TMDB season reads — bounded by MAX_INLINE_SEASON_FETCHES
  // above, so the whole miss set goes out as one wave.
  const fetched = await Promise.all(
    missing.map((seasonNumber) => fetchAndCacheSeason(externalId, seasonNumber)),
  );
  missing.forEach((seasonNumber, index) => {
    const payload = fetched[index];
    if (payload) bySeason.set(seasonNumber, payload);
  });
  return bySeason;
}

function collectEpisodes(bySeason: Map<number, CachedSeasonPayload>) {
  const episodes: CatchupEpisodeInput[] = [];
  for (const payload of bySeason.values()) {
    for (const episode of payload.episodes) {
      episodes.push({
        seasonNumber: episode.seasonNumber,
        episodeNumber: episode.episodeNumber,
        name: episode.name,
        overview: episode.overview,
        airDate: episode.airDate,
      });
    }
  }
  return episodes;
}

function findEpisodeRefs(
  bySeason: Map<number, CachedSeasonPayload>,
  stop: CatchupStopPoint,
): { stop: CatchupEpisodeRef; nextEpisode: CatchupEpisodeRef | null } {
  const stopSeason = bySeason.get(stop.seasonNumber);
  const stopEpisode = stopSeason?.episodes.find(
    (episode) => episode.episodeNumber === stop.episodeNumber,
  );
  let next: CatchupEpisodeRef | null = null;
  const laterInSeason = stopSeason?.episodes.find(
    (episode) => episode.episodeNumber === stop.episodeNumber + 1,
  );
  if (laterInSeason) {
    next = {
      seasonNumber: laterInSeason.seasonNumber,
      episodeNumber: laterInSeason.episodeNumber,
      name: null,
    };
  } else {
    const nextSeason = bySeason.get(stop.seasonNumber + 1);
    const firstOfNext = stopEpisode && !stopSeason?.episodes.some(e => e.episodeNumber > stop.episodeNumber)
      ? nextSeason?.episodes.find(e => e.episodeNumber === 1) : null;
    if (firstOfNext) {
      next = {
        seasonNumber: firstOfNext.seasonNumber,
        episodeNumber: firstOfNext.episodeNumber,
        name: null,
      };
    }
  }
  return {
    stop: { ...stop, name: stopEpisode?.name ?? null },
    nextEpisode: next,
  };
}

// ── Pipeline ────────────────────────────────────────────────────────────────

export async function getCatchupBrief(
  user: UserRow,
  input: CatchupInput,
): Promise<CatchupResult> {
  const startedAt = Date.now();
  const isPro = userHasPro(user);
  await enforceRateLimit(rateLimitKey("catchup-burst", user.id), 10, 60_000);

  const showRows = await db
    .select()
    .from(shows)
    .where(eq(shows.id, input.showId))
    .limit(1);
  const show = showRows[0];
  if (!show) {
    throw new ApiError(404, "show_not_found", "Show not found");
  }
  if (show.externalSource !== "tmdb") {
    throw new ApiError(
      503,
      "catchup_unavailable",
      "Episode details aren't available for this show yet",
    );
  }

  const stopPoint = await resolveStopPoint(user.id, show.id, input, show.externalId);

  const continuing = verifyCatchupSessionToken(input.sessionId, user.id, show.id);
  const key = catchupQuotaKey(user.id);
  const exhausted = () => new ApiError(403, "catchup_quota_exceeded", "You've used this month's free recaps");
  const balance = isPro ? null : (await peekQuota(key, CATCHUP_FREE_BRIEFS_PER_MONTH)).remaining;
  if (!continuing && balance === 0) throw exhausted();
  async function claim() {
    let remaining = balance;
    if (!continuing && !isPro) {
      const quota = await consumeQuota(key, CATCHUP_FREE_BRIEFS_PER_MONTH, CATCHUP_QUOTA_WINDOW_MS);
      if (!quota.allowed) throw exhausted();
      remaining = quota.remaining;
    }
    return { remaining, sessionId: continuing ? input.sessionId! : createCatchupSessionToken(user.id, show.id) };
  }

  // Briefs are user-independent for a given stop point, so the whole
  // userbase shares one generation per (show, episode, prompt version).
  // The cache check comes first: a hit only needs the stop season for the
  // episode refs, not every season back to the pilot.
  const cachedRows = await db
    .select()
    .from(catchupBriefs)
    .where(
      and(
        eq(catchupBriefs.showId, show.id),
        eq(catchupBriefs.seasonNumber, stopPoint.seasonNumber),
        eq(catchupBriefs.episodeNumber, stopPoint.episodeNumber),
        eq(catchupBriefs.version, CATCHUP_BRIEF_VERSION),
      ),
    )
    .limit(1);
  const bySeason = await loadSeasonPayloads(show.externalId, stopPoint, {
    refsOnly: Boolean(cachedRows[0]),
  });
  const refs = findEpisodeRefs(bySeason, stopPoint);
  if (cachedRows[0]) {
    console.info(
      "[catchup] cache-hit",
      show.id,
      `S${stopPoint.seasonNumber}E${stopPoint.episodeNumber}`,
      `ms=${Date.now() - startedAt}`,
    );
    return {
      ...await claim(),
      source: "recap",
      showId: show.id,
      stop: refs.stop,
      nextEpisode: refs.nextEpisode,
      brief: { openThreads: [], ...cachedRows[0].brief },
    };
  }

  const episodes = episodesUpTo(collectEpisodes(bySeason), stopPoint);
  const last = episodes.at(-1);
  if (!last || compareEpisodeOrder(last, stopPoint) !== 0) {
    throw new ApiError(
      503,
      "catchup_unavailable",
      "Episode details aren't available for this show yet",
    );
  }

  // Ground the digest's detail windows in Wikipedia plot summaries — far
  // richer than TMDB's teaser overviews. Best-effort: on any miss the brief
  // falls back to the TMDB text per episode.
  const detailEpisodes = episodes.slice(-CATCHUP_DETAIL_EPISODE_COUNT);
  const tmdbNames = new Map<number, Map<number, string | null>>();
  for (const [seasonNumber, payload] of bySeason) {
    const names = new Map<number, string | null>();
    for (const episode of payload.episodes) {
      names.set(episode.episodeNumber, episode.name);
    }
    tmdbNames.set(seasonNumber, names);
  }
  const wikiSummaries = await loadWikiEpisodeSummaries({
    externalId: show.externalId,
    title: show.title,
    year: show.year,
    seasons: [...new Set(detailEpisodes.map((episode) => episode.seasonNumber))],
    tmdbNames,
  });
  const groundedEpisodes = episodes.map((episode) => ({
    ...episode,
    wikiSummary:
      wikiSummaries.get(episode.seasonNumber)?.get(episode.episodeNumber) ?? null,
  }));
  const wikiCovered = groundedEpisodes
    .slice(-CATCHUP_DETAIL_EPISODE_COUNT)
    .filter((episode) => episode.wikiSummary).length;

  if (!last.overview?.trim() && !groundedEpisodes.at(-1)?.wikiSummary?.trim()) {
    throw new ApiError(503, "catchup_unavailable", "No summary is available for this episode. Try an earlier one.");
  }
  let brief: CatchupBrief | null = null;
  try {
    const raw = await generateJson<unknown>({
      ...buildCatchupPrompt({
        show: { title: show.title, year: show.year, overview: show.overview },
        episodes: groundedEpisodes,
        stop: stopPoint,
      }),
      model: CATCHUP_GENERATION_MODEL,
    });
    brief = sanitizeCatchupBrief(raw);
  } catch (error) {
    console.warn("[catchup] generation failed", error);
  }
  if (!brief || mentionsLaterEpisode(brief, stopPoint)) {
    // A real synopsis is a useful, clearly labelled fallback, not a paid
    // generation. Never persist it in the shared model cache.
    const synopsis = { lastTime: last.overview?.trim() ?? "", storySoFar: [], keyPlayers: [], openThreads: [] };
    if (synopsis.lastTime && !mentionsLaterEpisode(synopsis, stopPoint)) return {
      showId: show.id, sessionId: continuing ? input.sessionId! : "", remaining: balance,
      source: "synopsis", ...refs,
      brief: synopsis,
    };
    throw new ApiError(502, "catchup_generation_failed", "Couldn't prepare a recap. Try again in a moment.");
  }

  await db
    .insert(catchupBriefs)
    .values({
      id: createId("catchup"),
      showId: show.id,
      seasonNumber: stopPoint.seasonNumber,
      episodeNumber: stopPoint.episodeNumber,
      version: CATCHUP_BRIEF_VERSION,
      brief,
      createdAt: Date.now(),
    })
    .onConflictDoNothing();

  console.info(
    "[catchup] generated",
    show.id,
    `S${stopPoint.seasonNumber}E${stopPoint.episodeNumber}`,
    `episodes=${episodes.length}`,
    `wiki=${wikiCovered}/${detailEpisodes.length}`,
    `ms=${Date.now() - startedAt}`,
    `pro=${isPro}`,
  );
  return {
    ...await claim(),
    source: "recap",
    showId: show.id,
    stop: refs.stop,
    nextEpisode: refs.nextEpisode,
    brief,
  };
}

// Read-only status for the "N free catch-ups left" pill.
export async function getCatchupStatus(user: UserRow) {
  if (userHasPro(user)) {
    return { isPro: true, remaining: null };
  }
  const { remaining } = await peekQuota(
    catchupQuotaKey(user.id),
    CATCHUP_FREE_BRIEFS_PER_MONTH,
  );
  return { isPro: false, remaining };
}
