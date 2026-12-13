import { useEffect, useState } from "react";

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
  const [last, setLast] = useState(EMPTY);
  useEffect(() => {
    if (!enabled) setLast(EMPTY);
    else if (Array.isArray(result.data)) setLast({ query: text, rows: result.data });
  }, [enabled, result.data, text]);

  return {
    ...(enabled ? last : EMPTY),
    busy: enabled && (!ready || result.isLoading),
    error: ready && result.isError ? result.error : null,
    retry: result.refetch,
  };
}
