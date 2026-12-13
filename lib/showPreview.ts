import { queryClient } from "./queryClient";

// Paint the card's metadata on navigation. This is a preview in the normal
// show cache, always stale so mounting the screen requests the full record.
export function seedShowPreview<T extends { title: string }>(showId: string, show: T) {
  const key = ["plotlist-rpc", "query", "shows:get", { showId }];
  if (!showId || !show?.title || queryClient.getQueryData(key)) return;
  queryClient.setQueryData(key, {
    ...show,
    _id: showId,
    id: showId,
    isShowPreview: true,
    extendedDetails: null,
  }, { updatedAt: 0 });
}
