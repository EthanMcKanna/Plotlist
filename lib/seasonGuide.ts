// Warm the first seasons for the watch log. Later seasons load on selection.
export const PREFETCH_SEASONS = 3;
export const EPISODES_PER_PAGE = 12;
export const SEASON_DETAILS_RATE_LIMIT_ERROR = "Season details rate limit exceeded";

export type SeasonLoadState = "idle" | "loading" | "loaded" | "error";

export function episodePage(count: number, requested: number) {
  const pages = Math.max(1, Math.ceil(count / EPISODES_PER_PAGE));
  const page = Math.max(0, Math.min(requested, pages - 1));
  const start = page * EPISODES_PER_PAGE;
  return { page, pages, start, end: Math.min(count, start + EPISODES_PER_PAGE) };
}

export function getSeasonLoadErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.includes(SEASON_DETAILS_RATE_LIMIT_ERROR)) {
    return "Too many season requests. Try again in a moment.";
  }

  return "Couldn't load episodes for this season.";
}
