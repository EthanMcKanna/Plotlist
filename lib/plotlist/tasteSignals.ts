import {
  signalWeightForRating,
  signalWeightForWatchStatus,
  type TasteSignal,
} from "./recsRanking";

type ViewingHistory = {
  states: { showId: string; status: string; updatedAt: number }[];
  reviews: { showId: string; rating: number; at: number; episode: boolean }[];
  logs: { showId: string; count: number; at: number }[];
  favorites: string[];
};

// One title contributes one bounded opinion. A long-running series can have
// hundreds of episode ratings. Treat them as evidence about that series.
export function buildTasteSignals(history: ViewingHistory, now: number) {
  const titles = new Map<string, {
    status?: ViewingHistory["states"][number];
    rating?: ViewingHistory["reviews"][number];
    diary?: ViewingHistory["logs"][number];
    favorite?: boolean;
    episodes: number;
    episodeTotal: number;
    latestEpisode: number;
  }>();
  const entry = (id: string) => {
    let row = titles.get(id);
    if (!row) {
      row = { episodes: 0, episodeTotal: 0, latestEpisode: 0 };
      titles.set(id, row);
    }
    return row;
  };
  for (const state of history.states) entry(state.showId).status = state;
  for (const rating of history.reviews) {
    const row = entry(rating.showId);
    if (rating.episode) {
      row.episodes++;
      row.episodeTotal += rating.rating;
      row.latestEpisode = Math.max(row.latestEpisode, rating.at);
    } else if (!row.rating || row.rating.at < rating.at) {
      row.rating = rating;
    }
  }
  for (const diary of history.logs) entry(diary.showId).diary = diary;
  for (const id of history.favorites) entry(id).favorite = true;

  const signals: TasteSignal[] = [];
  for (const [showId, row] of titles) {
    const { status, rating, diary } = row;
    const dropped = status?.status === "dropped";
    const poorRating = rating && rating.rating < 2.5;
    // A diary entry can describe a show the viewer disliked. Explicit
    // negative choices override completion and passive viewing signals.
    if (dropped || poorRating) {
      signals.push({
        showId, weight: poorRating ? -1.6 : -1,
        at: Math.max(poorRating ? rating.at : 0, dropped ? status.updatedAt : 0),
      });
      continue;
    }
    if (row.favorite) signals.push({ showId, weight: 2.1, at: now });
    if (rating) signals.push({
      showId, weight: signalWeightForRating(rating.rating), at: rating.at,
    });
    if (!rating && row.episodes) {
      const opinion = signalWeightForRating(row.episodeTotal / row.episodes);
      const confidence = row.episodes / (row.episodes + 2);
      signals.push({ showId, weight: opinion * confidence, at: row.latestEpisode });
      if (opinion < 0 && row.episodes >= 3) continue;
    }
    const passive = rating || row.favorite ? 0.25 : 1;
    if (status) signals.push({
      showId, weight: signalWeightForWatchStatus(status.status) * passive, at: status.updatedAt,
    });
    if (diary) signals.push({
      showId, weight: Math.min(0.45, Math.log1p(diary.count) * 0.18) * passive, at: diary.at,
    });
  }
  return { signals, seenShowIds: new Set(titles.keys()) };
}
