import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { episodeProgress, reviews, showFacets, shows, tmdbDetailsCache, watchLogs, watchStates } from "../../db/schema";
import { applyConstraintFilters, type AskConstraints } from "../../lib/askPlotlist";
import { blendQueryWithSeed, describeQuery, rankDiscovery } from "../../lib/plotlist/discoveryRanking";
import { extractShowRuntimeMinutes } from "../../lib/watchInsights";
import { db } from "./db";
import { preferEstablishedShows } from "./catalog-duplicates";
import { embedSearchQuery } from "./gemini";
import { fetchShowVectors, getCachedTasteFacets, getFacetsForShows, queryVectorCandidates, vectorsAvailable } from "./recs";
import { chunkForSqlParams, queryInChunks } from "./sql-dialect";
import { extractProviderKeys } from "./streaming-arrivals";

export async function loadShowsByIds(ids: string[]) {
  const rows = await queryInChunks(ids, (chunk) => db.select().from(shows).where(inArray(shows.id, chunk)));
  return new Map(rows.map((row) => [row.id, row]));
}

// Indexed existence checks avoid scanning the entire diary for each Ask.
// Review-only watches and rewatches filed back on the watchlist count too.
export async function loadWatchStatusByShow(userId: string, ids: string[]) {
  const rows = await queryInChunks(ids, (chunk) => db.select({
    showId: shows.id,
    status: sql<string | null>`case when
      exists (select 1 from ${watchLogs} l where l.user_id = ${userId} and l.show_id = ${shows.id})
      or exists (select 1 from ${episodeProgress} e where e.user_id = ${userId} and e.show_id = ${shows.id})
      or exists (select 1 from ${reviews} r where r.author_id = ${userId} and r.show_id = ${shows.id})
      then 'seen' else ${watchStates.status} end`,
  }).from(shows).leftJoin(watchStates, and(eq(watchStates.showId, shows.id), eq(watchStates.userId, userId)))
    .where(inArray(shows.id, chunk)), 4);
  const statuses = new Map<string, string>();
  for (const row of rows) if (row.status) statuses.set(row.showId, row.status);
  return statuses;
}

export type ShowDetails = {
  episodeRunTimeMinutes: number | null;
  status: string | null;
  providerKeys: string[];
};

export async function loadDetailsByShowId(
  showRows: Array<typeof shows.$inferSelect>,
): Promise<Map<string, ShowDetails>> {
  const byShowId = new Map<string, ShowDetails>();
  const tmdbRows = showRows.filter((row) => row.externalSource === "tmdb");
  const showByExternalId = new Map(tmdbRows.map((row) => [row.externalId, row]));
  // Runtime, status, networks and US providers are the only fields the
  // concierge reads; extracting them in SQL turns ~4MB of payloads for a
  // 40-show candidate set into a few KB, and the chunks run as one wave.
  // Networks ride along so the provider resolver can apply its
  // originals-live-on-their-network rule.
  const parseJson = (raw: string | null) => {
    if (!raw) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  };
  const chunkRows = await Promise.all(
    chunkForSqlParams(tmdbRows.map((row) => row.externalId), 1).map((chunk) =>
      db
        .select({
          externalId: tmdbDetailsCache.externalId,
          status: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.status')`,
          episodeRunTime: sql<number | string | null>`coalesce(json_extract(${tmdbDetailsCache.payload}, '$.episodeRunTime'), json_extract(${tmdbDetailsCache.payload}, '$.episode_run_time[0]'), json_extract(${tmdbDetailsCache.payload}, '$.last_episode_to_air.runtime'))`,
          episodeRunTimeRawJson: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.episode_run_time')`,
          networksJson: sql<string | null>`json_extract(${tmdbDetailsCache.payload}, '$.networks')`,
          usProvidersJson: sql<string | null>`coalesce(json_extract(${tmdbDetailsCache.payload}, '$."watch/providers".results.US'), json_extract(${tmdbDetailsCache.payload}, '$.watchProviders.results.US'), json_extract(${tmdbDetailsCache.payload}, '$.watch_providers.results.US'))`,
        })
        .from(tmdbDetailsCache)
        .where(
          and(
            eq(tmdbDetailsCache.externalSource, "tmdb"),
            inArray(tmdbDetailsCache.externalId, chunk),
          ),
        ),
    ),
  );
  for (const row of chunkRows.flat()) {
    const show = showByExternalId.get(row.externalId);
    if (!show) continue;
    const payload = {
      status: row.status ?? undefined,
      episodeRunTime: row.episodeRunTime ?? undefined,
      episode_run_time: parseJson(row.episodeRunTimeRawJson),
      networks: parseJson(row.networksJson),
      watchProviders: { results: { US: parseJson(row.usProvidersJson) } },
    };
    byShowId.set(show.id, {
      episodeRunTimeMinutes: extractShowRuntimeMinutes(payload),
      status: typeof payload.status === "string" ? payload.status : null,
      providerKeys: extractProviderKeys(payload),
    });
  }
  return byShowId;
}

export async function embedDiscoveryQuery(constraints: AskConstraints) {
  const seedId = constraints.similarToShowId;
  const [query, seeds] = await Promise.all([
    embedSearchQuery(constraints.semanticQuery),
    seedId ? fetchShowVectors([seedId]).catch(() => null) : null,
  ]);
  return blendQueryWithSeed(query, seedId ? seeds?.get(seedId) : undefined);
}

async function lexicalCandidates(tokens: string[]) {
  if (!tokens.length || tokens.length > 6) return [];
  // Tokens are Unicode letters and numbers only. Quoting keeps FTS operators
  // literal. All terms must agree before a lexical hit can enter this pool.
  const match = tokens.map((word) => `"${word}"`).join(" ");
  const rows = await db.select({ showId: shows.id }).from(shows)
    .innerJoin(sql`(
      select rowid as rid, bm25(shows_fts, 8, 5, 1) as relevance from shows_fts
      where shows_fts match ${match} order by relevance, rowid limit 12
    ) hits`, sql`"shows".rowid = hits.rid`)
    .orderBy(sql`hits.relevance, hits.rid`);
  return rows.map((row) => row.showId);
}

export async function discoverShows(args: {
  constraints: AskConstraints;
  limit: number;
  vector?: number[];
  userId?: string;
  providers?: string[] | null;
  exclude?: string[];
  tonight?: boolean;
}) {
  const { constraints, vector, userId } = args;
  const query = describeQuery(constraints.semanticQuery);
  const excluded = new Set(args.exclude);
  if (constraints.similarToShowId) excluded.add(constraints.similarToShowId);
  const namedFacet = query.facet;
  // Search and Ask can fall back to local evidence. A saved list refresh
  // must fail rather than silently append items after a vector outage.
  async function retrieve() {
    if (vector) return queryVectorCandidates(vector, { topK: 80 });
    if (!vectorsAvailable() || !process.env.GEMINI_API_KEY) return [];
    const embedding = await embedDiscoveryQuery(constraints);
    return queryVectorCandidates(embedding, { topK: 80 });
  }
  const [response, lexical, category, preferences] = await Promise.all([
    retrieve().catch((error: unknown) => ({ error })),
    lexicalCandidates(query.tokens).catch(() => []),
    namedFacet ? db.select({ showId: showFacets.showId }).from(showFacets)
      .where(eq(showFacets.facetKey, namedFacet.key))
      .orderBy(desc(showFacets.score), showFacets.showId).limit(20) : [],
    userId ? getCachedTasteFacets(userId).catch(() => undefined) : undefined,
  ]);
  if ("error" in response && (vector || !(lexical.length || category.length))) throw response.error;
  const ann = new Map(("error" in response ? [] : response).map((m) => [m.showId, m.score]));
  const lexicalRanks = new Map(lexical.map((id, i) => [id, i + 1]));
  const ids = Array.from(new Set([...ann.keys(), ...lexical, ...category.map((item) => item.showId)]))
    .filter((id) => !excluded.has(id));
  const [showsById, statusByShow, facets] = await Promise.all([
    loadShowsByIds(ids),
    userId ? loadWatchStatusByShow(userId, ids) : new Map<string, string>(),
    getFacetsForShows(ids),
  ]);
  const eligible = preferEstablishedShows(ids.flatMap((id) => showsById.get(id) ?? [])).filter((row) => {
    const status = statusByShow.get(row.id);
    return row.title && row.posterUrl && (!status || status === "watchlist");
  });
  const needDetails = userId || constraints.maxEpisodeMinutes || constraints.finishedOnly ||
    constraints.airingOnly || constraints.onMyServices;
  const detailsByShowId = needDetails ? await loadDetailsByShowId(eligible) : new Map<string, ShowDetails>();
  const pool = eligible.map((row) => {
    const details = detailsByShowId.get(row.id);
    return {
      showId: row.id, year: row.year, episodeRunTimeMinutes: details?.episodeRunTimeMinutes,
      status: details?.status, providerKeys: details?.providerKeys,
      onWatchlist: statusByShow.get(row.id) === "watchlist",
      text: [row.title, row.originalTitle, row.overview].filter(Boolean).join(" "),
    };
  });
  const filtered = applyConstraintFilters(pool, constraints, args.providers);
  const ranked = rankDiscovery(query, filtered.map((item) => {
    const row = showsById.get(item.showId)!;
    return {
      ...row, showId: row.id, semanticScore: ann.get(row.id), lexicalRank: lexicalRanks.get(row.id),
      facets: facets.get(row.id) ?? [], watchlistBoost: args.tonight && item.onWatchlist,
      voteAverage: row.tmdbVoteAverage, voteCount: row.tmdbVoteCount, popularity: row.tmdbPopularity,
      unknownConstraints:
        Number(Boolean(constraints.maxEpisodeMinutes && !item.episodeRunTimeMinutes)) +
        Number(Boolean((constraints.airingOnly || constraints.finishedOnly) && !item.status)) +
        Number(Boolean((constraints.yearMin || constraints.yearMax) && !item.year)),
    };
  }), args.limit, preferences);
  return { ranked, showsById, detailsByShowId, statusByShow };
}
