// Recommendations v2 engine: taste profiles, vector candidate generation,
// similar shows, vibe search, and taste match. Data access + orchestration
// only — the ranking math lives in lib/plotlist/recsRanking.ts and the vector
// store is the Vectorize index (worker/vectorize.ts binding).
//
// Every entry point degrades gracefully: when the Vectorize binding, the
// Gemini key, or the show vectors are missing, callers fall back to the
// legacy heuristic paths in rpc.ts. See docs/recommendations-v2.md.

import { and, eq, gte, inArray, sql } from "drizzle-orm";

import {
  facetDefs,
  reviews,
  showFacets,
  shows,
  users,
  userTastePreferences,
  userTasteProfiles,
  watchLogs,
  watchStates,
} from "../../db/schema";
import { deferBackgroundWork } from "./background";
import { db } from "./db";
import { createId } from "./ids";
import { getVectorizeIndex } from "../../worker/vectorize";
import { EMBEDDING_VERSION } from "../../lib/plotlist/embeddingDoc";
import {
  buildRecommendationSignalFingerprint,
  cosineSimilarity,
  normalizeVector,
  weightedCentroid,
} from "../../lib/plotlist/embeddingUtils";
import {
  accumulateSignals,
  aggregateProfileFacets,
  normalizeSemanticScores,
  rankCandidates,
  tasteMatchPercent,
} from "../../lib/plotlist/recsRanking";

import { buildTasteSignals } from "../../lib/plotlist/tasteSignals";

const GET_BY_IDS_CHUNK = 20;
const PROFILE_MAX_SEEDS = 48;
const PROFILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NEGATIVE_CENTROID_DAMPING = 0.35;

export type TasteProfile = {
  userId: string;
  vector: number[];
  positiveSeeds: Array<{ showId: string; weight: number }>;
  negativeShowIds: string[];
  topFacets: Array<{ key: string; score: number }>;
  seenShowIds: Set<string>;
};

export function vectorsAvailable() {
  return getVectorizeIndex() !== null;
}

function isValidVector(vector: number[] | undefined): vector is number[] {
  return Array.isArray(vector) && vector.every(Number.isFinite) && vector.some((value) => value !== 0);
}

export async function fetchShowVectors(showIds: string[]): Promise<Map<string, number[]>> {
  const index = getVectorizeIndex();
  const result = new Map<string, number[]>();
  if (!index || showIds.length === 0) return result;
  const chunks: string[][] = [];
  for (let offset = 0; offset < showIds.length; offset += GET_BY_IDS_CHUNK) {
    chunks.push(showIds.slice(offset, offset + GET_BY_IDS_CHUNK));
  }
  // Chunks are independent Vectorize round trips — a 48-seed profile build
  // was three serial hops, now one.
  const batches = await Promise.all(chunks.map((chunk) => index.getByIds(chunk)));
  for (const vectors of batches) {
    for (const vector of vectors ?? []) {
      if (isValidVector(vector?.values)) {
        result.set(vector.id, vector.values);
      }
    }
  }
  return result;
}

// Interactive Ask can use the same recent profile as Home without building
// a centroid or reading the entire watch history on each refinement.
export async function getCachedTasteFacets(userId: string) {
  const [profile] = await db.select({ facets: userTasteProfiles.topFacets })
    .from(userTasteProfiles).where(and(
      eq(userTasteProfiles.userId, userId),
      eq(userTasteProfiles.embeddingVersion, EMBEDDING_VERSION),
      gte(userTasteProfiles.updatedAt, Date.now() - PROFILE_CACHE_TTL_MS),
    )).limit(1);
  return new Map((profile?.facets ?? []).map(({ key, score }) => [key, score]));
}

export async function gatherSignals(userId: string) {
  const now = Date.now();
  const logsSince = now - 365 * 86_400_000;
  const [states, ratings, logs, prefs] = await Promise.all([
    db.select({
      showId: watchStates.showId, status: watchStates.status, updatedAt: watchStates.updatedAt,
    }).from(watchStates).where(eq(watchStates.userId, userId)),
    db.select({
      showId: reviews.showId,
      rating: reviews.rating,
      at: sql<number>`coalesce(${reviews.updatedAt}, ${reviews.createdAt})`,
      episode: sql<boolean>`${reviews.episodeNumber} is not null`.mapWith(Boolean),
    }).from(reviews).where(eq(reviews.authorId, userId)),
    db.select({
      showId: watchLogs.showId,
      count: sql<number>`count(*)`,
      at: sql<number>`max(${watchLogs.watchedAt})`,
    }).from(watchLogs)
      .where(and(eq(watchLogs.userId, userId), gte(watchLogs.watchedAt, logsSince)))
      .groupBy(watchLogs.showId),
    db.select({ ids: userTastePreferences.favoriteShowIds })
      .from(userTastePreferences).where(eq(userTastePreferences.userId, userId))
      .unionAll(db.select({ ids: sql<string[]>`coalesce(${users.favoriteShowIds}, '[]')`.mapWith(userTastePreferences.favoriteShowIds) }).from(users).where(eq(users.id, userId))),
  ]);
  const favorites = Array.from(new Set(prefs.flatMap((pref) => pref.ids ?? []))).sort();
  const { signals, seenShowIds } = buildTasteSignals({ states, reviews: ratings, logs, favorites }, now);
  // Include every input that changes the vector. A favorite's effective
  // timestamp is "now", so fingerprint its id rather than the current clock.
  const fingerprint = buildRecommendationSignalFingerprint({
    watchSignals: [
      ...states.map((s) => `status:${s.showId}:${s.status}:${s.updatedAt}`),
      ...logs.map((l) => `log:${l.showId}:${l.count}:${l.at}`),
    ],
    reviewSignals: ratings.map((r) => `${r.showId}:${r.episode}:${r.rating}:${r.at}`),
    themeKey: `taste-v3:${favorites.join(",")}`,
    embeddingVersion: EMBEDDING_VERSION,
  });
  return { signals, seenShowIds, fingerprint, now };
}

async function loadFacetsForShows(showIds: string[]) {
  const byShow = new Map<string, Array<{ key: string; score: number }>>();
  if (showIds.length === 0) return byShow;
  const chunks: string[][] = [];
  for (let offset = 0; offset < showIds.length; offset += 90) {
    chunks.push(showIds.slice(offset, offset + 90));
  }
  const batches = await Promise.all(
    chunks.map((chunk) =>
      db.select({ showId: showFacets.showId, facetKey: showFacets.facetKey, score: showFacets.score })
        .from(showFacets).where(inArray(showFacets.showId, chunk)),
    ),
  );
  for (const row of batches.flat()) {
    const list = byShow.get(row.showId) ?? [];
    list.push({ key: row.facetKey, score: row.score });
    byShow.set(row.showId, list);
  }
  for (const list of byShow.values()) {
    list.sort((left, right) => right.score - left.score);
  }
  return byShow;
}

export async function getFacetsForShows(showIds: string[]) {
  return await loadFacetsForShows(showIds);
}

// Builds (or serves from user_taste_profiles cache) the user's taste vector.
// Returns null when the user has no usable signals or vectors are missing.
export async function getTasteProfile(
  userId: string,
  history?: ReturnType<typeof gatherSignals>,
): Promise<TasteProfile | null> {
  if (!vectorsAvailable()) return null;

  // The cached profile row doesn't depend on the signal scan — read both in
  // one wave and compare fingerprints afterwards.
  const [{ signals, seenShowIds, fingerprint, now }, cached] = await Promise.all([
    history ?? gatherSignals(userId),
    db
      .select()
      .from(userTasteProfiles)
      .where(eq(userTasteProfiles.userId, userId))
      .limit(1),
  ]);
  if (signals.length === 0) return null;

  if (
    cached[0] &&
    cached[0].signalFingerprint === fingerprint &&
    cached[0].embeddingVersion === EMBEDDING_VERSION &&
    now - cached[0].updatedAt < PROFILE_CACHE_TTL_MS &&
    isValidVector(cached[0].profileVector)
  ) {
    return {
      userId,
      vector: cached[0].profileVector,
      positiveSeeds: cached[0].positiveSeeds,
      negativeShowIds: cached[0].negativeShowIds,
      topFacets: cached[0].topFacets,
      seenShowIds,
    };
  }

  const byShow = accumulateSignals(signals, now);
  const positives = Array.from(byShow.entries())
    .filter(([, weight]) => weight > 0.05)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, PROFILE_MAX_SEEDS);
  const negatives = Array.from(byShow.entries())
    .filter(([, weight]) => weight < -0.1)
    .sort((left, right) => left[1] - right[1] || left[0].localeCompare(right[0]))
    .slice(0, 24);
  if (positives.length === 0) return null;

  const positiveSeeds = positives.map(([showId, weight]) => ({
    showId,
    weight: Number(weight.toFixed(4)),
  }));
  // Seed facets depend only on the seed ids, so they load alongside the
  // vectors instead of after them. Awaited only once the vectors prove the
  // profile buildable — an early `return null` below behaves exactly as
  // before, and the no-op catch keeps an unused failure from surfacing as an
  // unhandled rejection.
  // At most 48 positives and 24 negatives fit in a single D1 lookup.
  const vectorIds = [...positives.map(([id]) => id), ...negatives.map(([id]) => id)];
  const facetsBySeedPromise = loadFacetsForShows(vectorIds);
  facetsBySeedPromise.catch(() => {});
  const vectors = await fetchShowVectors(vectorIds);
  const positiveVectors = positives
    .map(([showId, weight]) => {
      const vector = vectors.get(showId);
      return vector ? { vector, weight } : null;
    })
    .filter((entry): entry is { vector: number[]; weight: number } => entry !== null);
  if (positiveVectors.length === 0) return null;

  const positiveCentroid = weightedCentroid(positiveVectors);
  if (!positiveCentroid) return null;
  const negativeVectors = negatives
    .map(([showId, weight]) => {
      const vector = vectors.get(showId);
      return vector ? { vector, weight: Math.abs(weight) } : null;
    })
    .filter((entry): entry is { vector: number[]; weight: number } => entry !== null);
  const negativeCentroid = negativeVectors.length > 0 ? weightedCentroid(negativeVectors) : null;

  // A single old drop should have less leverage than a sustained pattern.
  const negativeMass = negativeVectors.reduce((sum, item) => sum + item.weight, 0);
  const damping = NEGATIVE_CENTROID_DAMPING * negativeMass / (negativeMass + 2);
  const combined = positiveCentroid.map((value, index) =>
    negativeCentroid ? value - damping * negativeCentroid[index] : value,
  );
  const profileVector = normalizeVector(combined);

  const facetsBySeed = await facetsBySeedPromise;
  const topFacets = aggregateProfileFacets(
    [...positives, ...negatives].map(([showId, weight]) => ({
      weight,
      facets: facetsBySeed.get(showId) ?? [],
    })),
  );
  const negativeShowIds = negatives.map(([showId]) => showId);

  const profileId = cached[0]?.id ?? createId("tasteprof");
  const row = {
    userId,
    embeddingVersion: EMBEDDING_VERSION,
    signalFingerprint: fingerprint,
    profileVector,
    positiveSeeds,
    negativeShowIds,
    topFacets,
    updatedAt: now,
  };
  // The profile is already in hand; persisting it is a cache fill that
  // rides past the response.
  deferBackgroundWork(
    db.insert(userTasteProfiles).values({ id: profileId, createdAt: now, ...row })
      .onConflictDoUpdate({
        target: userTasteProfiles.userId, set: row,
        setWhere: sql`${userTasteProfiles.updatedAt} <= ${now}`,
      }),
    "taste profile upsert",
  );

  return { userId, vector: profileVector, positiveSeeds, negativeShowIds, topFacets, seenShowIds };
}

export async function queryVectorCandidates(
  vector: number[],
  options: { topK?: number; excludeIds?: Set<string> } = {},
): Promise<Array<{ showId: string; score: number }>> {
  const index = getVectorizeIndex();
  if (!index || !isValidVector(vector)) return [];
  const { matches } = await index.query(vector, {
    topK: Math.min(100, options.topK ?? 100),
    returnMetadata: "none",
    returnValues: false,
  });
  const best = new Map<string, number>();
  for (const match of matches ?? []) {
    if (!match.id || !Number.isFinite(match.score) || options.excludeIds?.has(match.id)) continue;
    best.set(match.id, Math.max(best.get(match.id) ?? -Infinity, match.score));
  }
  return Array.from(best, ([showId, score]) => ({ showId, score }))
    .sort((a, b) => b.score - a.score || a.showId.localeCompare(b.showId));
}

// ANN neighbors of an already-embedded show. Returns null (not []) when the
// vector path is unavailable so callers can fall back to the TMDB path.
export async function getSimilarShowIdsByVector(
  showId: string,
  topK = 40,
): Promise<Array<{ showId: string; score: number }> | null> {
  const index = getVectorizeIndex();
  if (!index) return null;
  const vectors = await fetchShowVectors([showId]);
  const vector = vectors.get(showId);
  if (!vector) return null;
  const matches = await queryVectorCandidates(vector, { topK: topK + 1 });
  return matches.filter((match) => match.showId !== showId).slice(0, topK);
}

// Percent-only variant for list surfaces (people discovery chips) — skips
// the shared-show hydration and picks ranking that profile pages need.
export async function computeTasteMatchPercent(viewerId: string, targetUserId: string) {
  const [viewerProfile, targetProfile] = await Promise.all([
    getTasteProfile(viewerId),
    getTasteProfile(targetUserId),
  ]);
  if (!viewerProfile || !targetProfile) return null;
  return tasteMatchPercent(cosineSimilarity(viewerProfile.vector, targetProfile.vector));
}

// Discovery needs only percentages. Read recent target vectors in one
// statement, rebuilding a bounded number of misses. Profile detail still
// validates the complete signal fingerprint on every request.
export async function computeTasteMatchPercentsForViewer(
  viewerId: string,
  targetUserIds: string[],
  maxBuilds = 3,
): Promise<Map<string, number>> {
  const percents = new Map<string, number>();
  const targets = Array.from(new Set(targetUserIds)).filter((id) => id !== viewerId).slice(0, 80);
  if (!targets.length || !vectorsAvailable()) return percents;
  const [viewer, cached] = await Promise.all([
    getTasteProfile(viewerId),
    db.select({ id: userTasteProfiles.userId, vector: userTasteProfiles.profileVector })
      .from(userTasteProfiles).where(and(
        inArray(userTasteProfiles.userId, targets),
        eq(userTasteProfiles.embeddingVersion, EMBEDDING_VERSION),
        gte(userTasteProfiles.updatedAt, Date.now() - PROFILE_CACHE_TTL_MS),
      )),
  ]);
  if (!viewer) return percents;
  const vectors = new Map(cached
    .filter(({ vector }) => vector.length === viewer.vector.length && isValidVector(vector))
    .map((item) => [item.id, item.vector]));
  const missing = targets.filter((id) => !vectors.has(id)).slice(0, maxBuilds);
  await Promise.all(missing.map(async (id) => {
    const profile = await getTasteProfile(id).catch(() => null);
    if (profile) vectors.set(id, profile.vector);
  }));
  for (const [id, vector] of vectors) {
    if (vector.length !== viewer.vector.length) continue;
    percents.set(id, tasteMatchPercent(cosineSimilarity(viewer.vector, vector)));
  }
  return percents;
}

// "Taste match" between the viewer and another user, for profile pages.
// Returns the calibrated percent plus the two things that make it feel real:
// WHY (shared facets + shared shows) and WHAT NOW (the target's loved shows
// the viewer hasn't seen, ranked by the viewer's own taste vector).
export async function computeTasteMatch(viewerId: string, targetProfile: TasteProfile) {
  const viewerProfile = await getTasteProfile(viewerId);
  if (!viewerProfile) return null;

  const percent = tasteMatchPercent(
    cosineSimilarity(viewerProfile.vector, targetProfile.vector),
  );

  // WHY, part 1: facets both profiles rank highly (scored by the weaker of
  // the two affinities so a facet only counts when it's genuinely mutual).
  const viewerFacets = new Map(viewerProfile.topFacets.map((facet) => [facet.key, facet.score]));
  const sharedFacets = targetProfile.topFacets
    .filter((facet) => viewerFacets.has(facet.key))
    .map((facet) => ({
      key: facet.key,
      score: Number(Math.min(facet.score, viewerFacets.get(facet.key) ?? 0).toFixed(4)),
    }))
    .sort((left, right) => right.score - left.score)
    .slice(0, 5);

  // WHY, part 2: shows in both users' positive seeds.
  const targetSeedWeights = new Map(
    targetProfile.positiveSeeds.map((seed) => [seed.showId, seed.weight]),
  );
  const sharedSeedIds = viewerProfile.positiveSeeds
    .filter((seed) => targetSeedWeights.has(seed.showId))
    .sort(
      (left, right) =>
        Math.min(right.weight, targetSeedWeights.get(right.showId) ?? 0) -
        Math.min(left.weight, targetSeedWeights.get(left.showId) ?? 0),
    )
    .map((seed) => seed.showId)
    .slice(0, 12);
  // WHAT NOW: their strongest positives the viewer hasn't touched, ordered by
  // a blend of how much THEY love it and how close it sits to the VIEWER's
  // taste vector — "picks from their shelf, sorted for you".
  const unseenSeeds = targetProfile.positiveSeeds
    .filter(
      (seed) =>
        !viewerProfile.seenShowIds.has(seed.showId) &&
        !viewerProfile.negativeShowIds.includes(seed.showId),
    )
    .slice(0, 40);
  const ids = unseenSeeds.map((seed) => seed.showId);
  const allIds = [...sharedSeedIds, ...ids];
  const [rows, vectors] = await Promise.all([
    allIds.length ? db.select().from(shows).where(inArray(shows.id, allIds)) : [],
    fetchShowVectors(ids),
  ]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const sharedShows = sharedSeedIds.flatMap((id) => byId.get(id) ?? []);
  const weights = new Map(unseenSeeds.map((seed) => [seed.showId, seed.weight]));
  const maxWeight = Math.max(...weights.values(), 1e-6);
  // Raw cosines are tightly clustered. Normalize before mixing the two
  // opinions or the partner's favorite order dominates every result.
  const normalized = normalizeSemanticScores(ids.flatMap((id) => {
    const vector = vectors.get(id);
    return vector && byId.get(id)?.posterUrl
      ? [{ showId: id, semanticScore: cosineSimilarity(viewerProfile.vector, vector) }] : [];
  }));
  const affinity = new Map(normalized.map((item) => [item.showId, item.semanticScore]));
  const picksForViewer = rankCandidates(unseenSeeds.flatMap(({ showId, weight }) => {
    const row = byId.get(showId);
    if (!row?.posterUrl) return [];
    return [{
      showId, semanticScore: 0.62 * (affinity.get(showId) ?? 0.35) + 0.38 * weight / maxWeight,
      year: row.year, voteCount: row.tmdbVoteCount, voteAverage: row.tmdbVoteAverage, genreIds: row.genreIds,
    }];
  }), { limit: 8, semanticWeight: 0.86, diversityStrength: 0.12 }).map(({ showId }) => ({
    show: byId.get(showId)!, theirWeight: weights.get(showId)!,
  }));

  return { percent, sharedFacets, sharedShows, picksForViewer };
}

// Attribution for "Because you watched X": among the user's strongest seeds,
// find the one closest to the recommendation.
export function attributeRecommendationToSeed(
  recVector: number[],
  seedVectors: Array<{ showId: string; vector: number[]; weight: number }>,
) {
  let best: { showId: string; similarity: number } | null = null;
  for (const seed of seedVectors) {
    const similarity = cosineSimilarity(recVector, seed.vector);
    if (!best || similarity > best.similarity) {
      best = { showId: seed.showId, similarity };
    }
  }
  return best && best.similarity >= 0.55 ? best : null;
}

export async function loadFacetDefsFromDb() {
  return await db.select().from(facetDefs);
}
