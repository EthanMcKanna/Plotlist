// Pure logic for memory search: "that show with the time loop I watched last
// winter" over the viewer's own watch history. Extracts a fuzzy time window
// from the query with cheap heuristics (no LLM call), strips the temporal /
// first-person framing so the embedding sees only the content description,
// and ranks candidates with an in-window boost. Server-side data access lives
// in api/_lib/memory-search.ts; this module stays jest-importable.

import { normalizeSemanticScores } from "./plotlist/recsRanking";

import { MS_PER_DAY, clampOffset, localDate, matchMemoryTime, type MemoryTimeWindow } from "./memoryTime";

export type { MemoryTimeWindow } from "./memoryTime";

// Watch timestamps near a window's edges still count — people's memory of
// "last winter" is fuzzy by a few weeks.
export const MEMORY_WINDOW_GRACE_MS = 21 * MS_PER_DAY;
export const MEMORY_RESULT_LIMIT = 10;
// Boost added to the normalized semantic score when the user actually watched
// the show inside the remembered window. Normalized scores span [0.35, 0.95],
// so this is decisive between close matches without letting a weak match win
// on recency alone.
const IN_WINDOW_BOOST = 0.3;

export type ParsedMemoryQuery = {
  semanticQuery: string;
  timeOnly?: boolean;
  window: MemoryTimeWindow | null;
};

// First-person watching phrases carry no content signal for the embedding:
// "that show ... I watched" → "that show ...".
const FRAMING_PATTERNS = [
  /\b(?:that|which)?\s*(?:i|we)\s+(?:was|were|got|had)?\s*(?:watch(?:ed|ing)?|saw|seen|binge[d]?(?:-watched)?|stream(?:ed|ing)?|finish(?:ed)?|start(?:ed)?)\b/gi,
];

function cleanupSemanticQuery(text: string): string {
  let cleaned = text;
  for (const pattern of FRAMING_PATTERNS) {
    cleaned = cleaned.replace(pattern, " ");
  }
  cleaned = cleaned
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/[,;:\s]+$/g, "")
    .trim();
  return cleaned;
}

export function parseMemoryQuery(
  rawText: string,
  options: { now?: number; utcOffsetMinutes?: number } = {},
): ParsedMemoryQuery {
  const now = options.now ?? Date.now();
  const offsetMinutes = clampOffset(options.utcOffsetMinutes);
  const text = rawText.replace(/\s+/g, " ").trim();

  const match = matchMemoryTime(text, now, offsetMinutes);
  const window = match?.window ?? null;
  const stripped = match ? text.replace(match.phrase, " ") : text;
  const content = cleanupSemanticQuery(stripped);
  const timeOnly = Boolean(
    window && /^(?:(?:what|which)(?: shows?)?(?: did| was| were| have)?|shows?)?[?.!\s]*$/i.test(content),
  );
  return { semanticQuery: content || text, window, timeOnly };
}

export type MemoryCandidate = {
  showId: string;
  semanticScore?: number;
  coverage?: number;
  exact?: boolean;
  lastWatchedAt: number | null;
  // Most recent watch timestamp inside the (grace-padded) window, when known.
  inWindowWatchedAt?: number | null;
};

export type RankedMemoryCandidate = MemoryCandidate & { finalScore: number };

export function rankMemoryCandidates(
  candidates: MemoryCandidate[],
  window: MemoryTimeWindow | null,
  limit = MEMORY_RESULT_LIMIT,
): RankedMemoryCandidate[] {
  const scores = new Map(normalizeSemanticScores(candidates.flatMap(({ showId, semanticScore }) =>
    semanticScore == null ? [] : [{ showId, semanticScore }],
  )).map((item) => [item.showId, item.semanticScore]));
  return candidates
    .map((candidate) => {
      const when = candidate.inWindowWatchedAt;
      const timeBoost = window && when != null
        ? IN_WINDOW_BOOST * (when >= window.startMs && when < window.endMs ? 1 : 0.45)
        : 0;
      const semanticScore = scores.get(candidate.showId);
      const coverage = candidate.coverage ?? 0;
      const score = semanticScore === undefined ? 0.25 + coverage * 0.46 : semanticScore + coverage * 0.24;
      return { ...candidate, finalScore: score + timeBoost + (candidate.exact ? 1.5 : 0) };
    })
    .sort(
      (left, right) =>
        right.finalScore - left.finalScore ||
        (right.inWindowWatchedAt ?? right.lastWatchedAt ?? 0) - (left.inWindowWatchedAt ?? left.lastWatchedAt ?? 0) ||
        left.showId.localeCompare(right.showId),
    )
    .slice(0, limit);
}

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

// "Watched Jan 2026" / "Watched this month" for result rows.
export function formatWatchedLabel(
  watchedAt: number | null,
  options: { now?: number; utcOffsetMinutes?: number } = {},
): string | null {
  if (watchedAt === null || !Number.isFinite(watchedAt)) return null;
  const now = options.now ?? Date.now();
  const offsetMinutes = clampOffset(options.utcOffsetMinutes);
  const watched = localDate(watchedAt, offsetMinutes);
  const current = localDate(now, offsetMinutes);
  if (
    watched.getUTCFullYear() === current.getUTCFullYear() &&
    watched.getUTCMonth() === current.getUTCMonth()
  ) {
    return "Watched this month";
  }
  return `Watched ${SHORT_MONTHS[watched.getUTCMonth()]} ${watched.getUTCFullYear()}`;
}
