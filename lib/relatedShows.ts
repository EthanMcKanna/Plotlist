import { facetByKey } from "./plotlist/facets";

type ShowFields = {
  id?: string | number;
  _id?: string;
  externalId?: string;
  title?: string;
  name?: string;
  original_name?: string;
  posterUrl?: string | null;
  posterPath?: string | null;
  poster_path?: string | null;
  first_air_date?: string;
  year?: number | null;
  backdropUrl?: string | null;
  overview?: string | null;
};

type Result = ShowFields & {
  show?: ShowFields;
  showId?: string;
  sharedFacetKeys?: string[];
  sharedGenres?: string[];
};

export type RelatedShow = {
  key: string;
  showId?: string;
  externalId?: string;
  title: string;
  year?: number;
  posterUrl: string;
  facetKeys: string[];
  genres: string[];
  preview: ShowFields & { title: string };
};

// The cached details fallback is raw TV metadata. Never turn a missing
// catalog ID into a route, or a synthetic "tmdb:…" key into an ingest ID.
export function relatedShows(rows: Result[], sourceId: string, sourceExternalId?: string): RelatedShow[] {
  const seen = new Set<string>([sourceId]);
  if (sourceExternalId) seen.add("tmdb:" + sourceExternalId);
  const result: RelatedShow[] = [];
  for (const row of rows) {
    if (!row) continue;
    const show = row.show ?? row;
    if (row._id?.startsWith("optimistic:") || show._id?.startsWith("optimistic:")) continue;
    const id = show._id ?? row._id ?? show.id;
    const showId = row.showId || (typeof id === "string" && id.startsWith("show_") ? id : undefined);
    if (showId?.startsWith("optimistic:")) continue;
    const raw = row.externalId ?? show.externalId ?? (!showId ? id : undefined);
    const externalId = raw != null ? String(raw).replace(/^tmdb:/, "") : undefined;
    if (!showId && (!externalId || !/^[1-9]\d*$/.test(externalId))) continue;
    const alias = externalId ? "tmdb:" + externalId : undefined;
    const key = showId ?? alias;
    const title = (show.title || row.title || show.name || show.original_name)?.trim();
    const path = show.posterUrl || row.posterUrl || show.posterPath || show.poster_path || row.poster_path;
    if (!key || !title || !path || seen.has(key) || (alias && seen.has(alias))) continue;
    seen.add(key);
    if (alias) seen.add(alias);
    const posterUrl = path.startsWith("/") ? "https://image.tmdb.org/t/p/w342" + path : path;
    const year = show.year || Number(show.first_air_date?.slice(0, 4)) || undefined;
    result.push({
      key, showId, externalId, title, year, posterUrl,
      facetKeys: (row.sharedFacetKeys ?? []).filter((key) => facetByKey(key)),
      genres: row.sharedGenres ?? [],
      preview: { ...show, title, year, externalId, posterUrl },
    });
  }
  return result;
}
