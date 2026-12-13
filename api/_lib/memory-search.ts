// Memory search: "that show with the time loop I watched last winter" —
// semantic search scoped to the viewer's own watch history. Instead of
// ANN-then-intersect (which loses recall over a small personal history), we
// fetch the history shows' vectors by id and score them exactly against the
// query embedding. Time phrases parse to a fuzzy window that boosts in-window
// watches; pure parsing/ranking lives in lib/memorySearch.ts.

import { and, asc, desc, eq, ne, sql } from "drizzle-orm";

import { episodeProgress, shows, users, watchLogs, watchStates } from "../../db/schema";
import {
  MEMORY_RESULT_LIMIT,
  MEMORY_WINDOW_GRACE_MS,
  formatWatchedLabel,
  parseMemoryQuery,
  rankMemoryCandidates,
  type MemoryCandidate,
  type MemoryTimeWindow,
} from "../../lib/memorySearch";
import { cosineSimilarity } from "../../lib/plotlist/embeddingUtils";
import { describeQuery, textEvidence } from "../../lib/plotlist/discoveryRanking";
import { db } from "./db";
import { embedSearchQuery } from "./gemini";
import { enforceRateLimit, rateLimitKey } from "./rate-limit";
import { fetchShowVectors, vectorsAvailable } from "./recs";

type UserRow = typeof users.$inferSelect;

// Cap on how many history shows get scored. getByIds fetches vectors in
// chunks of 20, so this bounds subrequests; in-window shows are kept first so
// a windowed query never loses its own era to the cap.
const MEMORY_HISTORY_LIMIT = 500;

export type MemoryMatch = {
  showId: string;
  title: string;
  year: number | null;
  posterUrl: string | null;
  watchedLabel: string | null;
  status: string | null;
};

export type MemorySearchResult = {
  matches: MemoryMatch[];
  windowLabel: string | null;
};

// Materialize the viewer's history before joining the catalog. One scan
// per evidence source yields both the latest watch and the best timestamp
// for the requested period. An exact hit wins over a grace-period rewatch.
export async function loadMemoryHistory(
  userId: string,
  window: { startMs: number; endMs: number } | null,
) {
  const start = window?.startMs ?? 0;
  const end = window?.endMs ?? 0;
  const inWindow = window ? sql`coalesce(
    max(case when watched >= ${start} and watched < ${end} then watched end),
    max(case when watched >= ${start - MEMORY_WINDOW_GRACE_MS}
      and watched < ${end + MEMORY_WINDOW_GRACE_MS} then watched end))` : sql`null`;
  return db.select({
    showId: shows.id, title: shows.title, originalTitle: shows.originalTitle,
    overview: sql<string | null>`substr(${shows.overview}, 1, 420)`,
    genreIds: shows.genreIds, year: shows.year, posterUrl: shows.posterUrl,
    lastWatchedAt: sql<number | null>`history.last_watch`,
    inWindowWatchedAt: sql<number | null>`history.window_watch`,
    status: sql<string | null>`history.watch_status`,
  }).from(shows).innerJoin(sql`(
    select show_id, coalesce(max(watched), max(changed)) as last_watch,
      ${inWindow} as window_watch, max(status) as watch_status
    from (
      select show_id, watched_at as watched, null as changed, null as status
        from ${episodeProgress} where user_id = ${userId}
      union all
      select show_id, watched_at, null, null from ${watchLogs} where user_id = ${userId}
      union all
      select show_id, null, updated_at, status from ${watchStates}
        where user_id = ${userId} and status != 'watchlist'
    )
    group by show_id
    order by (window_watch >= ${start} and window_watch < ${end}) desc,
      window_watch desc, last_watch desc, show_id
    limit ${MEMORY_HISTORY_LIMIT}
  ) history`, sql`history.show_id = "shows"."id"`);
}

// With no description to rank, this is a calendar lookup. Use both
// (user_id, watched_at) indexes, collapse rewatches inside that period and
// join only the latest ten titles. The fuzzy grace period belongs to clues
// like "that mystery last winter", not "what did I watch in 2023?".
async function periodMatches(
  userId: string,
  window: MemoryTimeWindow,
  clock: { now: number; utcOffsetMinutes?: number },
): Promise<MemoryMatch[]> {
  const watched = sql<number>`history.latest`;
  const rows = await db
    .select({
      showId: shows.id, title: shows.title, year: shows.year, posterUrl: shows.posterUrl,
      status: watchStates.status, watched,
    })
    .from(shows)
    .innerJoin(sql`(
      select show_id, max(watched_at) as latest from (
        select show_id, watched_at from ${episodeProgress}
          where user_id = ${userId} and watched_at >= ${window.startMs} and watched_at < ${window.endMs}
        union all
        select show_id, watched_at from ${watchLogs}
          where user_id = ${userId} and watched_at >= ${window.startMs} and watched_at < ${window.endMs}
      )
      group by show_id order by latest desc, show_id limit ${MEMORY_RESULT_LIMIT}
    ) history`, sql`history.show_id = ${shows.id}`)
    .leftJoin(watchStates, and(
      eq(watchStates.userId, userId), eq(watchStates.showId, shows.id), ne(watchStates.status, "watchlist"),
    ))
    .orderBy(desc(watched), asc(shows.id));
  return rows.map(({ watched, status, ...show }) => ({
    ...show, watchedLabel: formatWatchedLabel(watched, clock), status,
  }));
}

export async function searchMemory(
  user: UserRow,
  input: { text: string; utcOffsetMinutes?: number },
): Promise<MemorySearchResult> {
  const startedAt = Date.now();
  await enforceRateLimit(rateLimitKey("memory-burst", user.id), 30, 60_000);
  const parsed = parseMemoryQuery(input.text, {
    now: startedAt,
    utcOffsetMinutes: input.utcOffsetMinutes,
  });
  const clock = { now: startedAt, utcOffsetMinutes: input.utcOffsetMinutes };
  if (parsed.timeOnly && parsed.window) {
    return {
      matches: await periodMatches(user.id, parsed.window, clock),
      windowLabel: parsed.window.label,
    };
  }
  const entries = await loadMemoryHistory(user.id, parsed.window);
  if (!entries.length) return { matches: [], windowLabel: parsed.window?.label ?? null };

  const query = describeQuery(parsed.semanticQuery);
  const showsById = new Map(entries.map((row) => [row.showId, row]));
  const useVectors = vectorsAvailable() && Boolean(process.env.GEMINI_API_KEY);
  const [queryVector, vectors] = useVectors
    ? await Promise.all([
        embedSearchQuery(parsed.semanticQuery).catch(() => null),
        fetchShowVectors(entries.map((entry) => entry.showId)).catch(() => null),
      ])
    : [null, null];

  const candidates: MemoryCandidate[] = [];
  for (const entry of entries) {
    const evidence = textEvidence(query, entry);
    const vector = vectors?.get(entry.showId);
    const semanticScore = queryVector && vector && vector.length === queryVector.length
      ? cosineSimilarity(queryVector, vector) : undefined;
    // Unembedded titles must still be findable. A missing vector never
    // calibrates the cosine scores or admits unrelated history.
    if (semanticScore === undefined && !evidence.exact && evidence.coverage < 0.5) continue;
    candidates.push({
      showId: entry.showId, semanticScore, ...evidence,
      lastWatchedAt: entry.lastWatchedAt, inWindowWatchedAt: entry.inWindowWatchedAt,
    });
  }
  const ranked = rankMemoryCandidates(candidates, parsed.window, MEMORY_RESULT_LIMIT);
  const matches: MemoryMatch[] = [];
  for (const item of ranked) {
    const row = showsById.get(item.showId);
    if (!row || !row.title) continue;
    const labelSource =
      parsed.window && typeof item.inWindowWatchedAt === "number"
        ? item.inWindowWatchedAt
        : item.lastWatchedAt;
    matches.push({
      showId: item.showId,
      title: row.title,
      year: row.year ?? null,
      posterUrl: row.posterUrl ?? null,
      watchedLabel: formatWatchedLabel(labelSource, clock),
      status: row.status,
    });
  }

  console.info(
    "[memory] search",
    `window=${parsed.window?.label ?? "none"}`,
    `history=${entries.length}`,
    `scored=${candidates.length}`,
    `matches=${matches.length}`,
    `ms=${Date.now() - startedAt}`,
  );
  return { matches, windowLabel: parsed.window?.label ?? null };
}
