import { getLatestWatchedEpisode } from "./episodeProgressState";

export type GuidePosition = { seasonNumber: number; episodeNumber: number };

type GuideSeason = {
  season_number: number;
  episode_count?: number | null;
  air_date?: string | null;
};

// The guide receives regular seasons with episodes, in display order. A link
// wins over progress. Never move past a finale into a season that hasn't aired.
export function initialGuidePosition(
  seasons: readonly GuideSeason[],
  progress: readonly GuidePosition[] | undefined,
  isAvailable: (airDate?: string | null) => boolean,
  openSeason?: number,
  openEpisode?: number,
): GuidePosition | null {
  if (!seasons.length) return null;
  if (openSeason && seasons.some((s) => s.season_number === openSeason)) {
    return {
      seasonNumber: openSeason,
      episodeNumber: openEpisode && openEpisode > 0 ? openEpisode : 1,
    };
  }
  const latest = getLatestWatchedEpisode(progress);
  const index = latest ? seasons.findIndex((s) => s.season_number === latest.seasonNumber) : -1;
  if (!latest || index < 0) {
    return { seasonNumber: seasons[0].season_number, episodeNumber: 1 };
  }
  if (latest.episodeNumber < (seasons[index].episode_count ?? 0)) {
    return { ...latest, episodeNumber: latest.episodeNumber + 1 };
  }
  const next = seasons[index + 1];
  if (seasons[index].episode_count && next && isAvailable(next.air_date)) {
    return { seasonNumber: next.season_number, episodeNumber: 1 };
  }
  return latest;
}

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
