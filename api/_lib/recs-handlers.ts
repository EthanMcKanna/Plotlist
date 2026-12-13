// Vector-path implementations for the embeddings:* RPC surface.
//
// Each function returns `null` when the vector foundation can't serve the
// request (missing Vectorize binding, un-embedded show, signal-less user) so
// the handlers in rpc.ts can fall back to the legacy heuristic paths. Kept
// out of rpc.ts deliberately — everything here depends only on recs
// primitives, schema, and pure ranking math. See docs/recommendations-v2.md.

import { and, count, desc, eq, inArray, sql } from "drizzle-orm";

import { showFacets, shows, tmdbDetailsCache } from "../../db/schema";
import { db } from "./db";
import { facetFit } from "./facet-fit";
import { preferEstablishedShows } from "./catalog-duplicates";
import { discoverShows, loadShowsByIds } from "./discovery";
import {
  attributeRecommendationToSeed,
  computeTasteMatch,
  fetchShowVectors,
  getFacetsForShows,
  getSimilarShowIdsByVector,
  getTasteProfile,
  queryVectorCandidates,
  type gatherSignals,
  type TasteProfile,
} from "./recs";
import {
  dedupeRailItems,
  facetAffinity,
  normalizeSemanticScores,
  rankCandidates,
} from "../../lib/plotlist/recsRanking";
import { FACET_DEFS, FACET_GROUPS, facetByKey } from "../../lib/plotlist/facets";
import { relatedEvidence } from "../../lib/plotlist/discoveryFacets";
import { mapGenreIdsToNames } from "../../lib/plotlist/embeddingUtils";

type ShowRow = typeof shows.$inferSelect;

// Mirrors rpc.ts's showToDoc: raw row plus the legacy Convex-style aliases
// the client keys on.
function toShowDoc(row: ShowRow | null | undefined) {
  return row ? { ...row, _id: row.id, _creationTime: row.createdAt } : null;
}

// Ids TMDB lists as co-watch neighbors (recommendations + similar) for a
// show, extracted in SQL so the ~100KB cached payload stays in D1.
async function loadCoWatchExternalIds(externalId: string): Promise<Set<string>> {
  const rows = await db
    .select({
      recommendationsJson: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.recommendations.results')`,
      similarJson: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.similar.results')`,
    })
    .from(tmdbDetailsCache)
    .where(
      and(
        eq(tmdbDetailsCache.externalSource, "tmdb"),
        eq(tmdbDetailsCache.externalId, externalId),
      ),
    )
    .limit(1);
  const parseList = (raw: string | null): unknown[] => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  return new Set<string>(
    [...parseList(rows[0]?.recommendationsJson ?? null), ...parseList(rows[0]?.similarJson ?? null)]
      .map((item: any) => (item?.id != null ? String(item.id) : ""))
      .filter(Boolean),
  );
}

// ── Similar shows ───────────────────────────────────────────────────────────

// ANN neighbors blended with TMDB's co-watch recommendations (from the cached
// details payload). Returns the exact legacy item contract:
// {_id, showId, externalId, title, posterUrl, voteAverage, overview,
//  sharedGenres, show} — plus score and the strongest shared categories.
export async function getSimilarShowsV2(source: ShowRow, limit: number) {
  const matches = await getSimilarShowIdsByVector(source.id, 60);
  if (!matches || matches.length === 0) return null;

  const matchIds = matches.map((match) => match.showId);
  const [coWatchExternalIds, showsById, facetsById] = await Promise.all([
    loadCoWatchExternalIds(source.externalId),
    loadShowsByIds(matchIds),
    getFacetsForShows([source.id, ...matchIds]),
  ]);

  const uniqueIds = new Set(preferEstablishedShows([...showsById.values()], source).map((row) => row.id));
  const sourceFacets = (facetsById.get(source.id) ?? []).filter(({ key }) => facetFit(key, source) === 1);
  const shared = new Map<string, string[]>();
  const candidates = matches
    .filter((match) => uniqueIds.has(match.showId))
    .map((match) => {
      const row = showsById.get(match.showId);
      if (!row || !row.posterUrl || !row.title || row.externalId === source.externalId) return null;
      const facets = (facetsById.get(row.id) ?? []).filter(({ key }) => facetFit(key, row) === 1);
      const evidence = relatedEvidence(sourceFacets, facets);
      shared.set(row.id, evidence.keys);
      return {
        showId: row.id,
        semanticScore: match.score,
        voteAverage: row.tmdbVoteAverage,
        voteCount: row.tmdbVoteCount,
        popularity: row.tmdbPopularity,
        year: row.year,
        genreIds: row.genreIds,
        facetKeys: facets.map((facet) => facet.key),
        facetAffinity: sourceFacets.length ? evidence.affinity : undefined,
        coWatch: coWatchExternalIds.has(row.externalId),
      };
    })
    .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);

  const ranked = rankCandidates(normalizeSemanticScores(candidates), {
    limit,
    excludeShowIds: new Set([source.id]),
    semanticWeight: 0.77,
    diversityStrength: 0.1,
  });

  const sourceGenres = new Set(mapGenreIdsToNames(source.genreIds ?? undefined));
  return ranked.map((item) => {
    const row = showsById.get(item.showId)!;
    const sharedGenres = mapGenreIdsToNames(row.genreIds ?? undefined)
      .filter((genre) => sourceGenres.has(genre))
      .slice(0, 2);
    return {
      _id: row.id,
      showId: row.id,
      externalId: row.externalId,
      title: row.title,
      posterUrl: row.posterUrl,
      voteAverage:
        typeof row.tmdbVoteAverage === "number" && row.tmdbVoteAverage > 0
          ? row.tmdbVoteAverage
          : undefined,
      overview: row.overview ?? null,
      sharedGenres,
      sharedFacetKeys: shared.get(row.id) ?? [],
      score: Number(item.finalScore.toFixed(4)),
      show: toShowDoc(row) ?? undefined,
    };
  });
}

// ── Personalized recommendations ────────────────────────────────────────────

type PersonalizedItem = {
  _id: string;
  show: NonNullable<ReturnType<typeof toShowDoc>>;
  rank: number;
  score: number;
  homeReasons: string[];
  reason: string | null;
};

// `facetsById` is the facet map already loaded for the candidate pool (every
// pick is a candidate), so the facet fallback needs no second read.
async function buildReasons(
  picks: Array<{ showId: string; reasons: string[] }>,
  profile: TasteProfile,
  facetsById: Map<string, Array<{ key: string; score: number }>>,
): Promise<Map<string, string>> {
  const reasonByShow = new Map<string, string>();
  const topSeeds = profile.positiveSeeds.slice(0, 8);
  if (topSeeds.length === 0) return reasonByShow;

  const [seedVectors, pickVectors, seedShows] = await Promise.all([
    fetchShowVectors(topSeeds.map((seed) => seed.showId)),
    fetchShowVectors(picks.slice(0, 20).map((pick) => pick.showId)),
    db
      .select({ id: shows.id, title: shows.title })
      .from(shows)
      .where(inArray(shows.id, topSeeds.map((seed) => seed.showId))),
  ]);
  const seedTitleById = new Map(seedShows.map((row) => [row.id, row.title]));
  const seedList = topSeeds
    .map((seed) => {
      const vector = seedVectors.get(seed.showId);
      return vector ? { showId: seed.showId, vector, weight: seed.weight } : null;
    })
    .filter((seed): seed is NonNullable<typeof seed> => seed !== null);

  for (const pick of picks.slice(0, 20)) {
    const vector = pickVectors.get(pick.showId);
    if (!vector) continue;
    const attribution = attributeRecommendationToSeed(vector, seedList);
    const title = attribution ? seedTitleById.get(attribution.showId) : null;
    if (title) reasonByShow.set(pick.showId, `Because you watched ${title}`);
  }

  // Facet-based reasons for picks without a strong seed match.
  const profileFacetKeys = new Set(profile.topFacets.slice(0, 6).map((facet) => facet.key));
  for (const pick of picks) {
    if (reasonByShow.has(pick.showId)) continue;
    const match = (facetsById.get(pick.showId) ?? []).find((facet) =>
      profileFacetKeys.has(facet.key),
    );
    const def = match ? facetByKey(match.key) : null;
    if (def) reasonByShow.set(pick.showId, `${def.title} — one of your things`);
  }
  return reasonByShow;
}

// Candidate generation + ranking for the For You rail, on a profile already
// in hand: one Vectorize query, then shows and facets in a single wave.
// Null when the vector pool can't fill a rail (the For You RPC falls back to
// the heuristic path on null).
async function rankPersonalizedCandidates(profile: TasteProfile, limit: number, keepPartial = false) {
  const exclude = new Set<string>([...profile.seenShowIds, ...profile.negativeShowIds]);
  const matches = await queryVectorCandidates(profile.vector, {
    topK: Math.min(Math.max(limit * 6, 90), 100),
    excludeIds: exclude,
  });
  if (matches.length === 0) return null;

  const matchIds = matches.map((match) => match.showId);
  const [showsById, facetsById] = await Promise.all([
    loadShowsByIds(matchIds),
    getFacetsForShows(matchIds),
  ]);
  const preferences = new Map(profile.topFacets.map(({ key, score }) => [key, score]));
  const candidates = matches.flatMap((match) => {
    const row = showsById.get(match.showId);
    if (!row?.posterUrl || !row.title) return [];
    const facets = facetsById.get(row.id) ?? [];
    return [{
      showId: row.id,
      semanticScore: match.score,
      voteAverage: row.tmdbVoteAverage,
      voteCount: row.tmdbVoteCount,
      popularity: row.tmdbPopularity,
      year: row.year,
      genreIds: row.genreIds,
      facetKeys: facets.map((facet) => facet.key),
      facetAffinity: preferences.size && facets.length ? facetAffinity(facets, preferences) : undefined,
    }];
  });
  if (!candidates.length || (!keepPartial && candidates.length < Math.min(limit, 6))) return null;

  const ranked = rankCandidates(normalizeSemanticScores(candidates), {
    limit,
    diversityStrength: 0.2,
  });
  return { ranked, showsById, facetsById };
}

export async function getPersonalizedRecommendationsV2(
  userId: string | null | undefined,
  limit: number,
): Promise<PersonalizedItem[] | null> {
  if (!userId) return null;
  const profile = await getTasteProfile(userId);
  if (!profile) return null;

  const pool = await rankPersonalizedCandidates(profile, limit);
  if (!pool) return null;
  const { ranked, facetsById } = pool;
  const reasons = await buildReasons(
    ranked.map((item) => ({ showId: item.showId, reasons: item.reasons })),
    profile,
    facetsById,
  );

  return personalizedItems(pool, reasons);
}

type RankedPool = Awaited<ReturnType<typeof rankPersonalizedCandidates>>;

function personalizedItems(
  pool: NonNullable<RankedPool>,
  reasons?: Map<string, string>,
): PersonalizedItem[] {
  return pool.ranked.map((item, index) => {
    const doc = toShowDoc(pool.showsById.get(item.showId))!;
    return {
      _id: item.showId,
      show: {
        ...doc,
        homeScore: Number(item.finalScore.toFixed(4)),
        homeReasons: item.reasons,
      },
      rank: index + 1,
      score: Number(item.finalScore.toFixed(4)),
      homeReasons: item.reasons,
      reason: reasons?.get(item.showId) ?? null,
    };
  });
}

// ── Home rails ──────────────────────────────────────────────────────────────

// The home endpoint over-fetches up to 200 candidates per facet for
// deduplication. Keep descriptions and search text out of those reads.
// Facet detail and smart-list endpoints still serve complete show docs.
const homeFacetColumns = {
  id: shows.id,
  externalSource: shows.externalSource,
  externalId: shows.externalId,
  title: shows.title,
  year: shows.year,
  posterUrl: shows.posterUrl,
  backdropUrl: shows.backdropUrl,
  genreIds: shows.genreIds,
  originCountries: shows.originCountries,
  originalLanguage: shows.originalLanguage,
  tmdbPopularity: shows.tmdbPopularity,
  tmdbVoteAverage: shows.tmdbVoteAverage,
  tmdbVoteCount: shows.tmdbVoteCount,
  updatedAt: shows.updatedAt,
  createdAt: shows.createdAt,
};

type FacetRankRow = {
  facetScore: number;
  show: Pick<ShowRow,
    "id" | "title" | "posterUrl" | "tmdbVoteAverage" | "tmdbVoteCount" | "tmdbPopularity" | "year" | "genreIds" | "originCountries" | "originalLanguage"
  >;
};

function rankFacetRows(key: string, rows: FacetRankRow[], limit: number, excludeIds: Set<string>) {
  const year = new Date().getUTCFullYear();
  const pool = rows
    .filter((row) => row.show.posterUrl && row.show.title && !excludeIds.has(row.show.id))
    .map(({ show, facetScore }) => ({
      showId: show.id, semanticScore: facetScore, fit: facetFit(key, show),
      voteAverage: show.tmdbVoteAverage, voteCount: show.tmdbVoteCount,
      popularity: show.tmdbPopularity, year: show.year, genreIds: show.genreIds,
    }))
    .filter(({ fit }) => fit > 0);
  // Assigned facets are already calibrated. Preserve that absolute evidence
  // while separating ties among near-saturated scores and varying genres.
  const candidates = normalizeSemanticScores(pool).map((entry, i) => ({
    ...entry, semanticScore: entry.fit * (0.65 * pool[i].semanticScore + 0.35 * entry.semanticScore),
  }));
  return rankCandidates(candidates, {
    limit, semanticWeight: 0.62, diversityStrength: 0.13, nowYear: year,
  });
}

async function facetRailItems(
  facetKey: string,
  limit: number,
  excludeIds: Set<string>,
  homeOnly = false,
) {
  const rows = await db
    .select({ show: homeOnly ? homeFacetColumns : shows, facetScore: showFacets.score })
    .from(showFacets)
    .innerJoin(shows, eq(shows.id, showFacets.showId))
    .where(eq(showFacets.facetKey, facetKey))
    .orderBy(desc(showFacets.score), showFacets.showId)
    .limit(limit * 5);

  const rowsById = new Map(rows.map((row) => [row.show.id, row]));
  return rankFacetRows(facetKey, rows, limit, excludeIds).map((pick, index) => {
    const { show } = rowsById.get(pick.showId)!;
    const score = Number(pick.finalScore.toFixed(4));
    return {
      _id: show.id,
      show: { ...show, _id: show.id, _creationTime: show.createdAt, homeScore: score, homeReasons: ["taste"] },
      rank: index + 1, score, homeReasons: ["taste"],
    };
  });
}

// Rank once for both sections. Home never renders reason attribution.
export async function getHomeRecommendationsV2(
  userId: string | null | undefined,
  limit: number,
  limitPerRail?: number,
  history?: ReturnType<typeof gatherSignals>,
) {
  const profile = userId ? await getTasteProfile(userId, history) : null;
  if (!profile) return null;

  const pool = rankPersonalizedCandidates(profile, limit, Boolean(limitPerRail)).catch((error) => {
    console.warn("[recs] vector neighbors unavailable", error);
    return null;
  });
  const [ranked, sections] = await Promise.all([
    pool,
    limitPerRail
      ? buildFacetRails(profile, limitPerRail, pool, limit).catch((error) => {
          console.warn("[recs] facet rails unavailable", error);
          return null;
        })
      : null,
  ]);
  const items = ranked ? personalizedItems(ranked) : [];
  const combined = [...items, ...(sections?.supplement ?? [])];
  return {
    forYou: combined.length >= Math.min(6, limit) ? combined : null,
    rails: sections?.rails ?? null,
  };
}

// The standalone endpoint remains available to older clients.
export async function getHomeRecommendationRailsV2(
  userId: string | null | undefined,
  limitPerRail: number,
) {
  const profile = userId ? await getTasteProfile(userId) : null;
  if (!profile) return null;
  const sections = await buildFacetRails(profile, limitPerRail, rankPersonalizedCandidates(profile, limitPerRail));
  return sections.rails;
}

async function buildFacetRails(
  profile: TasteProfile,
  limitPerRail: number,
  rankedPool: Promise<RankedPool>,
  forYouLimit = 0,
) {
  const rails: Array<{ key: string; title: string; items: unknown[] }> = [];
  const usedShowIds = new Set<string>([...profile.seenShowIds, ...profile.negativeShowIds]);

  // Fetch the facet pools alongside the vector search. Each rail
  // over-fetches to absorb duplicates and keeps its own strongest matches.
  const facetDefs = profile.topFacets
    .slice(0, 3)
    .map((facet) => ({ key: facet.key, def: facetByKey(facet.key) }))
    .filter((entry): entry is { key: string; def: NonNullable<typeof entry.def> } =>
      Boolean(entry.def),
    );
  const [forYouPool, ...facetItems] = await Promise.all([
    rankedPool,
    ...facetDefs.map((entry) => facetRailItems(entry.key, limitPerRail * 2, usedShowIds, true)),
  ]);
  forYouPool?.ranked.forEach((item) => usedShowIds.add(item.showId));

  // Heavy viewers may have seen nearly every nearest neighbor. Interleave
  // their strongest interests from the already loaded facet pools, then
  // reserve the remaining titles for the individual rails.
  const rankedCount = forYouPool?.ranked.length ?? 0;
  const missing = forYouLimit - rankedCount;
  const supplement: Awaited<ReturnType<typeof facetRailItems>> = [];
  if (missing > 0) {
    for (let i = 0; i < limitPerRail * 2 && supplement.length < missing; i++) {
      for (const items of facetItems) {
        const item = items[i];
        if (!item || usedShowIds.has(item._id)) continue;
        usedShowIds.add(item._id);
        supplement.push({ ...item, rank: rankedCount + supplement.length + 1 });
        if (supplement.length === missing) break;
      }
    }
    // A hidden For You shelf must not consume the other rails' picks.
    if (rankedCount + supplement.length < Math.min(6, forYouLimit)) {
      forYouPool?.ranked.forEach((item) => usedShowIds.delete(item.showId));
      for (const item of supplement) usedShowIds.delete(item._id);
      supplement.length = 0;
    }
  }

  for (const [index, entry] of facetDefs.entries()) {
    if (rails.length >= 3) break;
    const items = dedupeRailItems(facetItems[index], usedShowIds, limitPerRail, 4);
    if (items.length) {
      rails.push({ key: `facet:${entry.key}`, title: entry.def.title, items });
    }
  }

  return { rails: rails.length > 0 ? rails : null, supplement };
}

// ── Smart lists (facet browse) ──────────────────────────────────────────────

const FEATURED_SMART_LIST_FACETS = [
  "prestige-antihero",
  "cozy-crime",
  "mind-bending",
  "feel-good",
  "true-crime-doc",
  "k-drama",
  "high-fantasy",
  "dark-comedy",
  "nordic-noir",
  "gentle-baking",
];

export async function getSmartListsV2(limitPerList: number) {
  const lists: Array<{ key: string; title: string; items: unknown[] }> = [];
  const used = new Set<string>();
  const featured = FEATURED_SMART_LIST_FACETS.map((facetKey) => ({
    facetKey,
    def: facetByKey(facetKey),
  })).filter((entry): entry is { facetKey: string; def: NonNullable<typeof entry.def> } =>
    Boolean(entry.def),
  );
  // One wave of indexed top-N reads instead of ten serial ones; the
  // first-list-wins dedupe below preserves the old ordering semantics.
  const railItems = await Promise.all(
    featured.map((entry) => facetRailItems(entry.facetKey, limitPerList * 2, used)),
  );
  for (const [index, entry] of featured.entries()) {
    if (lists.length >= 6) break;
    const items = dedupeRailItems(railItems[index], used, limitPerList, 4);
    if (items.length >= 4) {
      lists.push({
        key: `facet:${entry.facetKey}`,
        title: entry.def.title,
        items: items.map((item) => item.show),
      });
    }
  }
  return lists.length > 0 ? lists : null;
}

// Full facet catalog for category browsing surfaces.
export async function getFacetBrowse() {
  const counts = await db
    .select({ facetKey: showFacets.facetKey, showCount: count() })
    .from(showFacets)
    .groupBy(showFacets.facetKey);
  const countByKey = new Map<string, number>(
    counts.map((row) => [row.facetKey, Number(row.showCount)]),
  );
  return Object.entries(FACET_GROUPS).map(([groupKey, group]) => ({
    key: groupKey,
    title: group.title,
    facets: FACET_DEFS.filter((facet) => facet.group === groupKey).map((facet) => ({
      key: facet.key,
      title: facet.title,
      description: facet.description,
      showCount: countByKey.get(facet.key) ?? 0,
    })),
  }));
}

// Facet chips for the show detail page: the show's assigned categories,
// highest-affinity first. Pure D1 read — no vectors needed at request time,
// so this works even when the Vectorize binding is absent.
export async function getShowFacets(showId: string) {
  const entries = await db.select({
    key: showFacets.facetKey, score: showFacets.score,
    genreIds: shows.genreIds, originCountries: shows.originCountries, originalLanguage: shows.originalLanguage,
  }).from(showFacets).innerJoin(shows, eq(shows.id, showFacets.showId))
    .where(eq(showFacets.showId, showId))
    .orderBy(desc(showFacets.score), showFacets.facetKey);
  return entries.filter((entry) => facetFit(entry.key, entry) === 1)
    .map(({ key, score }) => ({ key, score }));
}

export async function getFacetShows(facetKey: string, limit: number) {
  const def = facetByKey(facetKey);
  if (!def) return null;
  // Rank on compact columns. Hydrate only the visible shortlist, with
  // its other category assignments in one indexed read, never per tap.
  const picks = await facetRailItems(facetKey, limit, new Set(), true);
  const ids = picks.map(({ _id }) => _id);
  const [docs, facets] = await Promise.all([loadShowsByIds(ids), getFacetsForShows(ids)]);
  const items = picks.map((item) => ({
    ...item,
    show: { ...docs.get(item._id), ...item.show },
    facetKeys: (facets.get(item._id) ?? []).map(({ key }) => key)
      .filter((key) => key !== facetKey && facetFit(key, item.show) === 1).slice(0, 7),
  }));
  return { key: def.key, title: def.title, description: def.description, items };
}

// D1 allows only five terms in a compound SELECT. Drive one indexed
// top-N lookup per key from a JSON array instead of joining UNION branches.
export async function getFacetPreviews(facetKeys: string[]) {
  const validKeys = [...new Set(facetKeys.filter((key) => facetByKey(key)))];
  if (!validKeys.length) return [];
  const limit = 3;
  const rows = await db
    .select({
      key: sql<string>`pool.facet_key`,
      facetScore: sql<number>`pool.score`,
      show: {
        id: shows.id, title: shows.title, posterUrl: shows.posterUrl,
        originCountries: shows.originCountries, originalLanguage: shows.originalLanguage,
        tmdbVoteAverage: shows.tmdbVoteAverage, tmdbVoteCount: shows.tmdbVoteCount,
        tmdbPopularity: shows.tmdbPopularity, year: shows.year, genreIds: shows.genreIds,
      },
    })
    .from(sql`json_each(${JSON.stringify(validKeys)}) requested
      cross join ${showFacets} pool on pool.id in (
        select id from ${showFacets}
        where facet_key = requested.value
        order by score desc, show_id limit ${limit * 5}
      )`)
    .innerJoin(shows, sql`${shows.id} = pool.show_id`)
    .orderBy(sql`pool.facet_key, pool.score desc, pool.show_id`);
  const groups = new Map<string, FacetRankRow[]>();
  for (const row of rows) {
    const group = groups.get(row.key) ?? [];
    group.push(row);
    groups.set(row.key, group);
  }
  return validKeys.map((key) => {
    const group = groups.get(key) ?? [];
    const postersById = new Map(group.map(({ show }) => [show.id, show.posterUrl]));
    const posters = rankFacetRows(key, group, limit, new Set())
      .map((item) => postersById.get(item.showId))
      .filter((url): url is string => Boolean(url));
    return { key, posters };
  });
}

// ── Vibe search ─────────────────────────────────────────────────────────────

export async function vibeSearchShows(query: string, limit: number) {
  const { ranked, showsById } = await discoverShows({
    constraints: { semanticQuery: query.trim() }, limit,
  });
  return ranked.map((item, index) => ({
    _id: item.showId,
    rank: index + 1,
    score: Number(item.finalScore.toFixed(4)),
    show: toShowDoc(showsById.get(item.showId)),
  }));
}

// ── Profile taste experience ────────────────────────────────────────────────

export async function getProfileTasteExperienceV2(
  viewerId: string | null | undefined,
  targetUserId: string,
) {
  const targetProfile = await getTasteProfile(targetUserId);
  if (!targetProfile) return null;

  const topFacets = targetProfile.topFacets
    .map((facet) => ({ def: facetByKey(facet.key), score: facet.score }))
    .filter((entry) => entry.def)
    .slice(0, 6);

  const favoriteSeedIds = targetProfile.positiveSeeds.slice(0, 8).map((seed) => seed.showId);
  const [seedRowsById, match] = await Promise.all([
    loadShowsByIds(favoriteSeedIds),
    viewerId && viewerId !== targetUserId ? computeTasteMatch(viewerId, targetProfile) : null,
  ]);
  const favoriteShows = favoriteSeedIds.flatMap((id) => seedRowsById.get(id) ?? []);

  const seedRows = favoriteShows
    .map((row) => toShowDoc(row))
    .filter((doc): doc is NonNullable<typeof doc> => Boolean(doc));

  const genreCounts = new Map<string, number>();
  for (const row of favoriteShows) {
    for (const genre of mapGenreIdsToNames(row.genreIds ?? undefined)) {
      genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
    }
  }
  const topGenres = Array.from(genreCounts.entries())
    .sort((left, right) => right[1] - left[1])
    .slice(0, 5)
    .map(([genre]) => genre);

  const facetTitles = topFacets.map((entry) => entry.def!.title);
  const tasteSummary =
    facetTitles.length > 0
      ? `Into ${facetTitles.slice(0, 3).join(", ")}${facetTitles.length > 3 ? " and more" : ""}`
      : null;

  let tasteMatch: {
    percent: number;
    sharedFavoriteShows: unknown[];
    sharedFacets: Array<{ key: string; title: string; score: number }>;
    picksForViewer: Array<{ show: unknown; theirWeight: number }>;
  } | null = null;
  if (match) {
    tasteMatch = {
      percent: match.percent,
      sharedFavoriteShows: match.sharedShows
        .map((row) => toShowDoc(row))
        .filter((doc): doc is NonNullable<typeof doc> => Boolean(doc)),
      sharedFacets: match.sharedFacets
        .map((facet) => {
          const def = facetByKey(facet.key);
          return def ? { key: facet.key, title: def.title, score: facet.score } : null;
        })
        .filter((facet): facet is NonNullable<typeof facet> => facet !== null),
      picksForViewer: match.picksForViewer.map((pick) => ({
        show: toShowDoc(pick.show),
        theirWeight: pick.theirWeight,
      })),
    };
  }

  return {
    topGenres,
    topFacets: topFacets.map((entry) => ({
      key: entry.def!.key,
      title: entry.def!.title,
      score: entry.score,
    })),
    favoriteShows: seedRows,
    tasteSummary,
    tasteMatch,
  };
}
