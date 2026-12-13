type CatalogTitle = {
  title: string;
  year?: number | null;
  originalLanguage?: string | null;
  originCountries?: string[] | null;
  tmdbVoteCount?: number | null;
  genreIds?: number[] | null;
};

function editionKey(row: CatalogTitle) {
  if (!row.title || !row.year || !row.originalLanguage || !row.originCountries?.length) return null;
  return [
    row.title.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " "),
    row.year, row.originalLanguage, [...row.originCountries].sort().join(","),
  ].join("|");
}

// A second TMDB id can be a bare copy of an established series. Only
// suppress an unclassified, zero-vote entry with a corroborating match.
// Never rewrite catalog ids or collapse remakes, translations or diary rows.
export function preferEstablishedShows<T extends CatalogTitle>(rows: T[], source?: CatalogTitle) {
  const sparse = (row: CatalogTitle) => row.tmdbVoteCount === 0 && !row.genreIds?.length;
  if (!rows.some(sparse) && !(source && sparse(source))) return rows;
  const established = new Set<string>();
  const remember = (row: CatalogTitle) => {
    if ((row.tmdbVoteCount ?? 0) < 1) return;
    const key = editionKey(row);
    if (key) established.add(key);
  };
  if (source) remember(source);
  rows.forEach(remember);
  const sparseSource = source && sparse(source) ? editionKey(source) : null;
  return rows.filter((row) => {
    const key = editionKey(row);
    if (!key) return true;
    if (sparse(row)) return !established.has(key);
    return key !== sparseSource || !row.tmdbVoteCount;
  });
}
