import { useCallback, useEffect, useSyncExternalStore } from "react";

import { getCachedFacetPosters, loadFacetPreviews, subscribeFacetPosters } from "./facetPreviewStore";
import { api } from "./plotlist/api";
import { fetchActionQuery } from "./plotlist/react";

// Public artwork can finish loading after its original screen unmounts.
// Subscribe in the recycled card so the parent screen stays out of the update.
export function useFacetPosters(key: string) {
  const subscribe = useCallback((notify: () => void) => subscribeFacetPosters(key, notify), [key]);
  const snapshot = useCallback(() => getCachedFacetPosters(key), [key]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useLoadFacetPreviews(facets: readonly { key: string }[] | undefined) {
  useEffect(() => {
    if (facets?.length) {
      void loadFacetPreviews(facets, (facetKeys) =>
        fetchActionQuery(api.embeddings.getFacetPreviews, { facetKeys }),
      );
    }
  }, [facets]);
}
