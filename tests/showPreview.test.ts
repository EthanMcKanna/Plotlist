import { afterEach, describe, expect, it } from "@jest/globals";

import { queryClient } from "../lib/queryClient";
import { seedShowPreview } from "../lib/showPreview";

const key = ["plotlist-rpc", "query", "shows:get", { showId: "s1" }];

afterEach(() => queryClient.clear());

describe("show preview", () => {
  it("makes a pressed card available immediately and leaves the query stale", () => {
    seedShowPreview("s1", { title: "Show", posterUrl: "/poster.jpg", year: 2026 });
    expect(queryClient.getQueryState(key)?.dataUpdatedAt).toBe(0);
    expect(queryClient.getQueryData(key)).toMatchObject({
      _id: "s1", title: "Show", posterUrl: "/poster.jpg", isShowPreview: true,
    });
  });

  it("never replaces a previously loaded detail payload with a card", () => {
    const cached = { _id: "s1", title: "Show", extendedDetails: { seasons: [] } };
    queryClient.setQueryData(key, cached);
    seedShowPreview("s1", { title: "Preview" });
    expect(queryClient.getQueryData(key)).toBe(cached);
  });
});
