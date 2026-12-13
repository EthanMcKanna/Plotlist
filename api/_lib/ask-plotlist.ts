// Ask Plotlist pipeline: parse → retrieve → filter → explain. The pure logic
// (chip mapping, constraint filters, prompts) lives in lib/askPlotlist.ts;
// this module owns data access, the LLM calls, quota, and session tokens.
// See docs/ask-plotlist-v1-plan.md.

import { and, desc, eq, gte } from "drizzle-orm";

import { reviews, shows, users, watchStates } from "../../db/schema";
import {
  applyRefinement,
  ASK_MOOD_CHIPS,
  ASK_TIME_CHIPS,
  buildAskQueryFromChips,
  buildExplainPrompt,
  buildParsePrompt,
  mergeParsedConstraints,
  REFINEMENT_CHIPS,
  pickReason,
  type AskPick,
  type AskChips,
  type AskConstraints,
  type ExplainCandidate,
  type TasteAnchor,
} from "../../lib/askPlotlist";
import { mapGenreIdsToNames } from "../../lib/plotlist/embeddingUtils";
import { explainedPicks } from "../../lib/plotlist/discoveryRanking";
import { discoverShows, loadShowsByIds } from "./discovery";
import { hmacSha256, safeEqual } from "./crypto";
import { db } from "./db";
import { getServerEnv } from "./env";
import { ApiError } from "./errors";
import { generateJson } from "./gemini";
import { userHasPro } from "./pro";
import { consumeQuota, enforceRateLimit, peekQuota, rateLimitKey } from "./rate-limit";

type UserRow = typeof users.$inferSelect;

export type AskInput = {
  text?: string;
  chips?: AskChips;
  refinement?: string;
  sessionId?: string;
  excludeShowIds?: string[];
  priorConstraints?: AskConstraints;
};

export type { AskPick } from "../../lib/askPlotlist";

export type AskResult = {
  sessionId: string;
  picks: AskPick[];
  remaining: number | null;
  // Echoed back so "Save this vibe" can persist the exact parsed query
  // without a second LLM parse. Old clients ignore these.
  constraints: AskConstraints;
  displayQuery: string;
};

// ── Sessions + quota ────────────────────────────────────────────────────────
// A session = the initial ask plus unlimited refinements for 15 minutes.
// Stateless HMAC token, same signing scheme as the calendar feed token but
// with an expiry.

const ASK_SESSION_TTL_MS = 15 * 60 * 1000;
export const ASK_FREE_SESSIONS_PER_MONTH = 3;
const ASK_QUOTA_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;

type AskSessionTokenPayload = {
  userId: string;
  purpose: "ask-session";
  exp: number;
};

function signPayload(encodedPayload: string) {
  return hmacSha256(encodedPayload, getServerEnv().JWT_SECRET);
}

export function createAskSessionToken(userId: string, now = Date.now()) {
  const payload: AskSessionTokenPayload = {
    userId,
    purpose: "ask-session",
    exp: now + ASK_SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return `${encodedPayload}.${signPayload(encodedPayload)}`;
}

// Returns true only for a well-signed, unexpired token belonging to this
// user. An expired refinement must never silently spend a new session.
export function verifyAskSessionToken(
  token: string | undefined,
  userId: string,
  now = Date.now(),
): boolean {
  if (!token) return false;
  const [encodedPayload, signature] = token.split(".");
  if (!encodedPayload || !signature) return false;
  if (!safeEqual(signature, signPayload(encodedPayload))) return false;
  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as AskSessionTokenPayload;
    return (
      payload.purpose === "ask-session" &&
      payload.userId === userId &&
      typeof payload.exp === "number" &&
      payload.exp > now
    );
  } catch {
    return false;
  }
}

export function askQuotaKey(userId: string) {
  return rateLimitKey("ask", userId);
}

// ── Context loading ─────────────────────────────────────────────────────────

const EXPLAIN_CANDIDATE_LIMIT = 12;
const TASTE_ANCHOR_LIMIT = 12;
const MAX_PICKS = 6;

// Up to 12 grounding titles: favorites ∪ shows reviewed ≥ 4.5 ∪ most-recent
// finished shows. These make the reasons personal instead of generic.
async function loadTasteAnchors(user: UserRow): Promise<TasteAnchor[]> {
  const yearAgo = Date.now() - 365 * 24 * 60 * 60 * 1000;
  const [reviewRows, finishedRows] = await Promise.all([
    db
      .select({ showId: reviews.showId, rating: reviews.rating })
      .from(reviews)
      .where(and(eq(reviews.authorId, user.id), gte(reviews.rating, 4.5)))
      .orderBy(desc(reviews.createdAt))
      .limit(TASTE_ANCHOR_LIMIT),
    db
      .select({ showId: watchStates.showId })
      .from(watchStates)
      .where(
        and(
          eq(watchStates.userId, user.id),
          eq(watchStates.status, "finished"),
          gte(watchStates.updatedAt, yearAgo),
        ),
      )
      .orderBy(desc(watchStates.updatedAt))
      .limit(TASTE_ANCHOR_LIMIT),
  ]);

  const notes = new Map<string, string>();
  for (const favoriteId of user.favoriteShowIds ?? []) {
    if (!notes.has(favoriteId)) notes.set(favoriteId, "an all-time favorite");
  }
  for (const row of reviewRows) {
    if (!notes.has(row.showId)) notes.set(row.showId, `rated ${row.rating} stars`);
  }
  for (const row of finishedRows) {
    if (!notes.has(row.showId)) notes.set(row.showId, "recently finished");
  }

  const anchorIds = [...notes.keys()].slice(0, TASTE_ANCHOR_LIMIT);
  if (anchorIds.length === 0) return [];
  const showsById = await loadShowsByIds(anchorIds);
  return anchorIds
    .map((showId) => {
      const row = showsById.get(showId);
      return row ? { title: row.title, note: notes.get(showId)! } : null;
    })
    .filter((anchor): anchor is TasteAnchor => anchor !== null);
}

// ── Pipeline ────────────────────────────────────────────────────────────────

function chipLabels(chips: AskChips | undefined) {
  const time = ASK_TIME_CHIPS.find((chip) => chip.id === chips?.time)?.label;
  const mood = ASK_MOOD_CHIPS.find((chip) => chip.id === chips?.mood)?.label;
  return { time, mood };
}

async function composeConstraints(input: AskInput, continuing: boolean) {
  const freeText = input.text?.trim() || null;
  const { constraints: chipConstraints } = buildAskQueryFromChips({
    time: input.chips?.time ?? null,
    mood: input.chips?.mood ?? null,
    freeText,
    onMyServices: input.chips?.onMyServices,
  });

  const prior = continuing && input.refinement ? input.priorConstraints : undefined;
  let constraints = prior ?? chipConstraints;
  if (!prior && freeText) {
    // Only free text needs the LLM parse; chips are already structured.
    try {
      const parsed = await generateJson<Partial<AskConstraints>>(
        buildParsePrompt(freeText),
      );
      // A rewrite of free text must not erase the explicit chips.
      const rewritten = buildAskQueryFromChips({
        ...input.chips, freeText: parsed?.semanticQuery?.trim() || freeText,
      });
      constraints = mergeParsedConstraints(chipConstraints, { ...parsed, semanticQuery: rewritten.semanticText });
    } catch (error) {
      console.warn("[ask] parse failed; using raw text", error);
    }
  }

  if (input.refinement && Object.hasOwn(REFINEMENT_CHIPS, input.refinement)) {
    let firstPickTitle: string | null = null;
    const firstExcludeId = input.excludeShowIds?.[0];
    if (input.refinement === "more_like_1" && firstExcludeId) {
      const rows = await db
        .select({ title: shows.title })
        .from(shows)
        .where(eq(shows.id, firstExcludeId))
        .limit(1);
      firstPickTitle = rows[0]?.title ?? null;
      if (firstPickTitle) constraints = { ...constraints, similarToShowId: firstExcludeId };
    }
    constraints = applyRefinement(constraints, input.refinement, { firstPickTitle });
    // "More like #1" should still be allowed to resurface close neighbors of
    // the pick itself, but never the previous picks verbatim — exclusions
    // below handle that.
  }
  return { ...constraints, semanticQuery: constraints.semanticQuery.slice(0, 500) };
}

export async function askPlotlist(user: UserRow, input: AskInput): Promise<AskResult> {
  const startedAt = Date.now();
  const isPro = userHasPro(user);

  await enforceRateLimit(rateLimitKey("ask-burst", user.id), 30, 60_000);
  const continuing = verifyAskSessionToken(input.sessionId, user.id);
  if (input.refinement && !continuing) {
    throw new ApiError(409, "ask_session_expired", "Start a new ask to keep refining.");
  }
  const key = askQuotaKey(user.id);
  const exhausted = () => new ApiError(403, "ask_quota_exceeded", "You've used this month's free asks");
  let remaining = isPro ? null : (await peekQuota(key, ASK_FREE_SESSIONS_PER_MONTH)).remaining;
  if (!continuing && remaining === 0) throw exhausted();

  // Read taste in parallel with parsing. An unavailable taste history
  // should not break a request with explicit criteria.
  const [constraints, tasteAnchors] = await Promise.all([
    composeConstraints(input, continuing), loadTasteAnchors(user).catch(() => []),
  ]);
  const { time: timeLabel, mood: moodLabel } = chipLabels(input.chips);
  const displayQuery =
    input.text?.trim() ||
    [moodLabel, timeLabel, input.chips?.onMyServices && "On my services"].filter(Boolean).join(" · ") ||
    "Tonight’s picks";

  const { ranked: matches, showsById, statusByShow, detailsByShowId } = await discoverShows({
    constraints, limit: EXPLAIN_CANDIDATE_LIMIT, userId: user.id,
    providers: user.streamingProviders, exclude: input.excludeShowIds, tonight: !input.text?.trim(),
  });
  const titles = new Set<string>();
  const ranked = matches.filter(({ showId }) => {
    const show = showsById.get(showId);
    if (!show) return false;
    const identity = show.title.trim().toLowerCase() + "/" + show.year;
    if (titles.has(identity)) return false;
    titles.add(identity);
    return true;
  });
  // Empty searches and failed retrievals do not spend a free session.
  // The atomic write still arbitrates simultaneous successful requests.
  if (!ranked.length) {
    return { sessionId: continuing ? input.sessionId! : "", picks: [], remaining, constraints, displayQuery };
  }
  if (!isPro && !continuing) {
    const quota = await consumeQuota(key, ASK_FREE_SESSIONS_PER_MONTH, ASK_QUOTA_WINDOW_MS);
    if (!quota.allowed) throw exhausted();
    remaining = quota.remaining;
  }
  const sessionId = continuing ? input.sessionId! : createAskSessionToken(user.id);

  // Explain: reasons grounded in the viewer's taste anchors. Any LLM
  // flakiness degrades to ranked picks with a templated reason — the
  // endpoint never 500s because a model had a bad day.
  const explainCandidates: ExplainCandidate[] = ranked.map((item) => {
    const row = showsById.get(item.showId)!;
    return {
      showId: item.showId,
      title: row.title,
      year: row.year,
      genres: mapGenreIdsToNames(row.genreIds ?? undefined).slice(0, 3),
      overview: row.overview,
      runtime: detailsByShowId.get(item.showId)?.episodeRunTimeMinutes,
      onWatchlist: statusByShow.get(item.showId) === "watchlist",
    };
  });

  let reasons: unknown;
  if (ranked.length > 0) {
    try {
      const explained = await generateJson<{
        picks: Array<{ showId: string; reason: string }>;
      }>(
        buildExplainPrompt({
          query: displayQuery,
          constraints,
          tasteAnchors,
          candidates: explainCandidates,
        }),
      );
      reasons = explained.picks;
    } catch (error) {
      console.warn("[ask] explain failed; falling back to ranked picks", error);
    }
  }
  const candidates = new Map(explainCandidates.map(c => [c.showId, c]));
  const orderedPicks = explainedPicks(ranked, reasons, MAX_PICKS, (showId) => {
    const candidate = candidates.get(showId)!;
    return pickReason({ ...candidate, genres: candidate.genres ?? [] });
  });

  const picks: AskPick[] = orderedPicks.map((pick) => {
    const row = showsById.get(pick.showId)!;
    const details = detailsByShowId.get(pick.showId);
    return {
      showId: pick.showId,
      title: row.title,
      year: row.year ?? null,
      posterUrl: row.posterUrl ?? null,
      backdropUrl: row.backdropUrl ?? null,
      runtime: details?.episodeRunTimeMinutes ?? null,
      genres: candidates.get(pick.showId)?.genres,
      reason: pick.reason.trim(),
      onWatchlist: statusByShow.get(pick.showId) === "watchlist",
      providerKeys: details?.providerKeys ?? [],
    };
  });

  console.info(
    "[ask] done",
    `picks=${picks.length}`,
    `ms=${Date.now() - startedAt}`,
    `pro=${isPro}`,
    `session=${continuing ? "reused" : "new"}`,
  );
  return { sessionId, picks, remaining, constraints, displayQuery };
}

// Read-only status for the "N free asks left" pill.
export async function getAskStatus(user: UserRow) {
  if (userHasPro(user)) {
    return { isPro: true, remaining: null };
  }
  const { remaining } = await peekQuota(
    askQuotaKey(user.id),
    ASK_FREE_SESSIONS_PER_MONTH,
  );
  return { isPro: false, remaining };
}
