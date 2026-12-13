import { mapGenreIdsToNames, normalizeVector } from "./embeddingUtils";
import { FACET_DEFS } from "./facets";
import { facetAffinity, normalizeSemanticScores, rankCandidates } from "./recsRanking";

const FILLER = new Set("a an and are about for from i in is it me my of on or please show shows something series that the to tv watch what where with".split(" "));

function words(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function describeQuery(text: string) {
  const all = words(text);
  const content = all.filter((word) => !FILLER.has(word));
  // Titles such as "From" and "You" must be searchable, too.
  const tokens = [...new Set(content.length ? content : all)].slice(0, 12);
  const title = all.join(" ");
  const phrase = " " + title + " ";
  // Only explicit categories add candidates. Never expand a word embedded
  // in an unrelated title ("crime" inside "crimes", for example).
  const facet = FACET_DEFS.filter((def) => {
    const label = words(def.title).join(" ");
    return title === label || (label.includes(" ") && phrase.includes(" " + label + " "));
  }).sort((a, b) => b.title.length - a.title.length)[0];
  return { title, tokens, facet };
}

type SearchText = { title: string; originalTitle?: string | null; overview?: string | null; genreIds?: number[] | null };

export function textEvidence(query: ReturnType<typeof describeQuery>, show: SearchText) {
  const titles = [words(show.title), words(show.originalTitle ?? "")];
  const exact = Boolean(query.title && titles.some((title) => title.join(" ") === query.title));
  const terms = new Set([...titles.flat(), ...words(show.overview ?? ""),
    ...words(mapGenreIdsToNames(show.genreIds ?? undefined).join(" "))]);
  const coverage = query.tokens.filter((token) => terms.has(token)).length / Math.max(1, query.tokens.length);
  return { exact, coverage };
}

export function blendQueryWithSeed(query: number[], seed?: number[]) {
  if (!seed || seed.length !== query.length) return query;
  const blended = normalizeVector(query.map((value, i) => 0.42 * value + 0.58 * seed[i]));
  return blended.some((x) => x !== 0) ? blended : query;
}

type DiscoveryCandidate = SearchText & {
  showId: string;
  semanticScore?: number;
  lexicalRank?: number;
  facets: { key: string; score: number }[];
  watchlistBoost?: boolean;
  unknownConstraints?: number;
  year?: number | null;
  voteCount?: number | null;
  voteAverage?: number | null;
  popularity?: number | null;
};

// Combine independent evidence only after applying all filters. Documents
// missing an embedding can enter via title or a calibrated category, but
// never stretch or compress the vector neighborhood's score distribution.
export function rankDiscovery(
  query: ReturnType<typeof describeQuery>,
  candidates: DiscoveryCandidate[],
  limit: number,
  preferences?: ReadonlyMap<string, number>,
) {
  const vectors = candidates.flatMap(({ showId, semanticScore }) =>
    semanticScore === undefined ? [] : [{ showId, semanticScore }]);
  const scores = new Map(normalizeSemanticScores(vectors).map((item) => [item.showId, item.semanticScore]));
  const pool = candidates.map((item) => {
    const { coverage, exact } = textEvidence(query, item);
    const semantic = scores.get(item.showId);
    const facet = item.facets.find(({ key }) => key === query.facet?.key)?.score ?? 0;
    const lexical = item.lexicalRank ? 1 / (1 + (item.lexicalRank - 1) / 5) : 0;
    const base = semantic ?? (vectors.length ? 0.32 : 0.5);
    // Explicit intent wins. Prior taste breaks close ties in personal Ask
    // sessions and cannot affect a shared saved list or public search.
    const personal = preferences?.size ? 0.06 * facetAffinity(item.facets, preferences) : 0;
    const relevance = personal + 0.82 * base + 0.13 * coverage + 0.08 * lexical +
      (semantic === undefined ? 0.33 : 0.16) * facet + (item.watchlistBoost ? 0.05 : 0) -
      Math.min(0.24, (item.unknownConstraints ?? 0) * 0.12);
    return {
      showId: item.showId, year: item.year, genreIds: item.genreIds, voteCount: item.voteCount,
      voteAverage: item.voteAverage, popularity: item.popularity,
      facetKeys: item.facets.map((f) => f.key),
      semanticScore: exact ? 1.25 : Math.min(1, relevance),
    };
  });
  return rankCandidates(pool, { limit, semanticWeight: 0.82, diversityStrength: 0.09 });
}

// A model can choose between nearby recommendations. It cannot invent an
// id, repeat a card or displace the best match with the last candidate.
export function explainedPicks(
  ranked: { showId: string }[],
  explained: unknown,
  limit: number,
  fallback: (showId: string) => string,
) {
  const reasons = new Map<string, { reason: string; order: number }>();
  const allowed = new Set(ranked.map((item) => item.showId));
  const seen = new Set<string>();
  for (const pick of Array.isArray(explained) ? explained : []) {
    const id = pick?.showId;
    if (!allowed.has(id) || reasons.has(id) || typeof pick.reason !== "string") continue;
    const reason = pick.reason.trim().replace(/\s+/g, " ");
    const normalized = reason.toLowerCase();
    if (!reason || reason.length > 140 || seen.has(normalized) || /https?:\/\/|\bid=/.test(normalized)) continue;
    seen.add(normalized);
    reasons.set(id, { reason, order: reasons.size });
  }
  return ranked.map(({ showId }, i) => {
    const explanation = reasons.get(showId);
    const bonus = explanation ? 2.5 / (1 + 0.3 * explanation.order) : 0;
    return { showId, reason: explanation?.reason ?? fallback(showId), order: i - bonus };
  }).sort((a, b) => a.order - b.order).slice(0, limit).map(({ showId, reason }) => ({ showId, reason }));
}
