import { queryClient } from "../queryClient";
import { api } from "./api";
import { callAction } from "./rpc";

export type CatchupEpisodeRef = {
  seasonNumber: number;
  episodeNumber: number;
  name: string | null;
};

export type CatchupResult = {
  source?: "recap" | "synopsis";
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

// Stop-specific cache entries prevent a later recap from being displayed
// after the viewer moves the boundary back. Only the signed session is shared.
export function fetchCatchupBrief(showId: string, stop?: { seasonNumber: number; episodeNumber: number }) {
  const args = { showId, ...stop };
  const prefix = ["plotlist-rpc", "action", api.catchup.getBrief.__name];
  const queryKey = [...prefix, args];
  return queryClient.fetchQuery<CatchupResult>({
    queryKey,
    retry: false,
    staleTime: query => (query.state.data as CatchupResult | undefined)?.source === "synopsis" ? 0 : 14 * 60_000,
    gcTime: 15 * 60_000,
    queryFn: ({ signal }) => {
      const cached = queryClient.getQueryCache().findAll({ queryKey: [...prefix, { showId }] })
        .filter(q => (q.state.data as CatchupResult | undefined)?.sessionId)
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]?.state.data as CatchupResult | undefined;
      return callAction<CatchupResult>(
        api.catchup.getBrief, { ...args, sessionId: cached?.sessionId }, { signal },
      );
    },
  });
}
