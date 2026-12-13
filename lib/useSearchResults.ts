import { useEffect, useRef } from "react";

import { api } from "./plotlist/api";
import { useActionQuery } from "./plotlist/react";

const EMPTY: { query: string; rows: any[] } = { query: "", rows: [] };
const CACHE_MS = 5 * 60_000;

// Unsubscribe as soon as typing resumes so react-query can abort obsolete
// requests. Keep the last successful rows visible through debounce and errors.
export function useSearchResults(
  mode: "shows" | "vibe",
  enabled: boolean,
  text: string,
  debounced: string,
) {
  const ready = enabled && text === debounced;
  const result = useActionQuery(
    mode === "shows" ? api.shows.searchCatalog : api.embeddings.searchByVibe,
    ready ? (mode === "shows" ? { text } : { query: text, limit: 20 }) : "skip",
    { staleTime: CACHE_MS, gcTime: CACHE_MS, retry: false },
  );
  // The query already owns the result. Keep only a fallback for a debounce
  // or failed refresh, without a second render on every response.
  const previous = useRef<{ mode: typeof mode; query: string; rows: any[] } | null>(null);
  const rows = Array.isArray(result.data) ? result.data : undefined;
  useEffect(() => {
    if (!enabled || previous.current?.mode !== mode) previous.current = null;
    if (enabled && rows) previous.current = { mode, query: text, rows };
  }, [enabled, mode, rows, text]);

  const fallback = enabled && previous.current?.mode === mode ? previous.current : EMPTY;
  return {
    query: rows ? text : fallback.query,
    rows: rows ?? fallback.rows,
    busy: enabled && (!ready || result.isLoading),
    error: ready && result.isError ? result.error : null,
    retry: result.refetch,
  };
}
