import { facetByKey } from "../../lib/plotlist/facets";

type CatalogSignals = {
  genreIds?: number[] | null;
  originCountries?: string[] | null;
  originalLanguage?: string | null;
};

const origins: Record<string, string[]> = {
  "k-drama": ["KR"], "k-thriller": ["KR"], "j-drama-anime-adjacent": ["JP"],
  "c-drama": ["CN", "TW", "HK"], "british-crime": ["GB"], "british-comedy": ["GB"],
  "nordic-noir": ["DK", "FI", "IS", "NO", "SE"], "turkish-drama": ["TR"],
  "indian-series": ["IN"], "french-series": ["FR"], "german-series": ["DE"],
  "aussie-kiwi": ["AU", "NZ"],
};

// An embedding can pick up the subject of a documentary or a word in
// the title. Reject contradictions, demote uncorroborated subgenres and
// stay neutral on incomplete metadata. Moods are deliberately cross-genre.
export function facetFit(key: string, show: CatalogSignals) {
  const def = facetByKey(key);
  if (!def) return 0;
  const countries = origins[key];
  if (countries && show.originCountries?.length &&
    !show.originCountries.some((country) => countries.includes(country))) return 0;
  if (key === "spanish-thriller" && show.originalLanguage && show.originalLanguage !== "es") return 0;
  const genres = show.genreIds;
  if (!genres?.length) return 1;
  if (def.group === "animation" && !genres.includes(16)) return 0.65;
  if (def.group === "comedy" && key !== "sketch-variety" && !genres.includes(35)) {
    return genres.includes(99) || genres.includes(10763) ? 0 : 0.72;
  }
  if (key === "cozy-crime") {
    if (genres.includes(99) && !genres.includes(18) && !genres.includes(35)) return 0;
    if (!genres.includes(80) && !genres.includes(9648)) return 0.72;
  }
  if (key === "hard-scifi" && !genres.includes(10765)) return 0.72;
  if ((key.endsWith("-doc") || key === "docuseries") && !genres.includes(99)) return 0.72;
  return 1;
}
