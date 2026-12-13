// Blend ("For us") pure logic: pair-fairness candidate scoring and the
// Gemini explain prompt. Data access, privacy gating, quota, and the LLM
// call live in api/_lib/blend.ts — this module stays unit-testable.

import { normalizeSemanticScores } from "./plotlist/recsRanking";

export type BlendPairCandidate = {
  showId: string;
  // Vectorize match score against the blended (mean) centroid.
  centroidScore: number;
  // Exact per-person cosine, or null for a missing show vector.
  simViewer: number | null;
  simPartner: number | null;
};

export const MAX_BLEND_PICKS = 8;
export const MIN_BLEND_PICKS = 4;

// How much an imbalanced pick (great for one person, meh for the other) is
// penalized on top of scoring by the weaker side's affinity.
const BLEND_IMBALANCE_PENALTY = 0.15;
// Lower confidence for candidates missing their exact per-person scores.
const CENTROID_ONLY_PENALTY = 0.1;

// Each viewer gets an independent percentile distribution so that their
// raw cosine scales can differ. Keep a smaller contribution from the
// centroid for stability when the two profiles are nearly identical.
export function scoreBlendCandidates(
  candidates: BlendPairCandidate[],
): Array<{ showId: string; semanticScore: number }> {
  const relative = (key: "simViewer" | "simPartner" | "centroidScore") =>
    new Map(normalizeSemanticScores(candidates.flatMap((item) =>
      item[key] === null ? [] : [{ showId: item.showId, semanticScore: item[key] }],
    ), 0, 1).map((item) => [item.showId, item.semanticScore]));
  const viewer = relative("simViewer");
  const partner = relative("simPartner");
  const centroid = relative("centroidScore");
  return candidates.map(({ showId }) => {
    const a = viewer.get(showId);
    const b = partner.get(showId);
    const center = centroid.get(showId) ?? 0;
    const semanticScore = a == null || b == null
      ? Math.max(0, center * 0.6 - CENTROID_ONLY_PENALTY)
      : 0.7 * Math.min(a, b) + 0.3 * center - BLEND_IMBALANCE_PENALTY * Math.abs(a - b);
    return { showId, semanticScore };
  });
}

// Provider keys both people subscribe to, preserving the first list's order.
export function intersectProviderKeys(
  viewerKeys: string[] | null | undefined,
  partnerKeys: string[] | null | undefined,
): string[] {
  const partnerSet = new Set(partnerKeys ?? []);
  return (viewerKeys ?? []).filter((key) => partnerSet.has(key));
}

// ── Explain prompt ──────────────────────────────────────────────────────────

export type BlendExplainCandidate = {
  showId: string;
  title: string;
  year?: number | null;
  genres?: string[];
  overview?: string | null;
  onViewerWatchlist: boolean;
  onPartnerWatchlist: boolean;
};

const OVERVIEW_TRUNCATE_CHARS = 160;

export function buildBlendExplainPrompt({
  viewerName,
  partnerName,
  viewerAnchors,
  partnerAnchors,
  sharedFacetTitles,
  candidates,
}: {
  viewerName: string;
  partnerName: string;
  viewerAnchors: string[];
  partnerAnchors: string[];
  sharedFacetTitles: string[];
  candidates: BlendExplainCandidate[];
}): { system: string; user: string; schema: object } {
  const candidateLines = candidates.map((candidate) => {
    const overview = (candidate.overview ?? "").slice(0, OVERVIEW_TRUNCATE_CHARS);
    const bits = [
      `id=${candidate.showId}`,
      candidate.title + (candidate.year ? ` (${candidate.year})` : ""),
      candidate.genres?.length ? candidate.genres.join("/") : null,
      candidate.onViewerWatchlist ? `ON ${viewerName.toUpperCase()}'S WATCHLIST` : null,
      candidate.onPartnerWatchlist ? `ON ${partnerName.toUpperCase()}'S WATCHLIST` : null,
      overview || null,
    ].filter(Boolean);
    return `- ${bits.join(" — ")}`;
  });

  return {
    system: [
      `You are Plotlist's Blend concierge, picking shows for two people to watch together. Neither has seen any of the candidates.`,
      `The viewer reading this is ${viewerName}; their blend partner is ${partnerName}. Address ${viewerName} as "you" and call ${partnerName} by name.`,
      `Pick the ${MIN_BLEND_PICKS} to ${MAX_BLEND_PICKS} best shows FROM THE CANDIDATE LIST ONLY — never invent shows, and use each candidate's exact id. Order picks best-first.`,
      `Each reason is one line of at most 140 characters that shows why the pick works for BOTH of them — connect it to each person's taste below, not just one side's.`,
      `duoLine: one warm line (at most 120 characters) describing where their two tastes meet. No show plots, no cringe.`,
      `Never spoil plots. Never mention ids. Vary the reasons — no two should read alike.`,
      `If a candidate is on someone's watchlist, it's fine to nod to that.`,
    ].join("\n"),
    user: [
      `Shows ${viewerName} loves:\n${viewerAnchors.map((title) => `- ${title}`).join("\n") || "- (no history yet)"}`,
      `Shows ${partnerName} loves:\n${partnerAnchors.map((title) => `- ${title}`).join("\n") || "- (no history yet)"}`,
      sharedFacetTitles.length
        ? `Tastes they share: ${sharedFacetTitles.join(", ")}`
        : null,
      `Candidates:\n${candidateLines.join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    schema: {
      type: "OBJECT",
      properties: {
        duoLine: { type: "STRING" },
        picks: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              showId: { type: "STRING" },
              reason: { type: "STRING" },
            },
            required: ["showId", "reason"],
          },
        },
      },
      required: ["picks"],
    },
  };
}

// Best display handle for prompt + UI copy: display name, then name, then
// username, then a neutral fallback.
export function blendDisplayName(user: {
  displayName?: string | null;
  name?: string | null;
  username?: string | null;
}): string {
  return (
    user.displayName?.trim() ||
    user.name?.trim() ||
    (user.username ? `@${user.username}` : "") ||
    "your friend"
  );
}
