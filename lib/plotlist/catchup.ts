import { queryClient } from "../queryClient";
import { api } from "./api";
import { callAction } from "./rpc";

export type CatchupEpisodeRef = {
  seasonNumber: number;
  episodeNumber: number;
  name: string | null;
};

export type CatchupResult = {
  sessionId: string;
  remaining: number | null;
  showId: string;
  stop: CatchupEpisodeRef;
  nextEpisode: CatchupEpisodeRef | null;
  brief: {
    storySoFar: Array<{ title: string; body: string }>;
    lastTime: string;
    keyPlayers: Array<{ name: string; note: string }>;
    // Absent on cached v1 briefs.
    openThreads?: string[];
  };
};

// One in-flight and one cached brief per show. Progress invalidation
// expires the story but keeps the server token, so requesting a new stop
// point within the same 15-minute session doesn't spend another free brief.
export function fetchCatchupBrief(showId: string) {
  const queryKey = ["plotlist-rpc", "action", api.catchup.getBrief.__name, { showId }];
  return queryClient.fetchQuery({
    queryKey,
    retry: false,
    staleTime: 14 * 60_000,
    gcTime: 15 * 60_000,
    queryFn: ({ signal }) => {
      const cached = queryClient.getQueryData<CatchupResult>(queryKey);
      return callAction<CatchupResult>(
        api.catchup.getBrief, { showId, sessionId: cached?.sessionId }, { signal },
      );
    },
  });
}
