import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { queryClient } from "../lib/queryClient";
import { useSearchResults } from "../lib/useSearchResults";

const mockSearch = jest.fn<(args: unknown, signal: AbortSignal) => Promise<unknown>>();
jest.mock("../lib/plotlist/rpc", () => ({
  callAction: (_fn: unknown, args: unknown, options: { signal: AbortSignal }) =>
    mockSearch(args, options.signal),
}));
jest.mock("../lib/plotlist/auth", () => ({}));

afterEach(() => {
  queryClient.clear();
  mockSearch.mockReset();
});

describe("search requests", () => {
  it("aborts superseded work before the debounce and ignores late results", async () => {
    let resolveOld!: (rows: unknown[]) => void;
    mockSearch.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
    mockSearch.mockResolvedValueOnce([{ title: "New" }]);
    const { result, rerender } = renderHook(
      ({ text, debounced }: { text: string; debounced: string }) => useSearchResults("shows", true, text, debounced),
      { initialProps: { text: "old", debounced: "old" } },
    );
    const signal = mockSearch.mock.calls[0][1];
    rerender({ text: "new", debounced: "old" });
    expect(signal.aborted).toBe(true);
    expect(mockSearch).toHaveBeenCalledTimes(1);
    rerender({ text: "new", debounced: "new" });
    await waitFor(() => expect(result.current.query).toBe("new"));
    await act(async () => resolveOld([{ title: "Old" }]));
    expect(result.current.rows).toEqual([{ title: "New" }]);
  });

  it("never shows rows from one search mode while the other mode loads", async () => {
    mockSearch.mockResolvedValueOnce([{ title: "Title match" }])
      .mockImplementationOnce(() => new Promise(() => {}));
    const { result, rerender } = renderHook(
      (mode: "shows" | "vibe") => useSearchResults(mode, true, "small town", "small town"),
      { initialProps: "shows" as "shows" | "vibe" },
    );
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    rerender("vibe");
    expect(result.current.rows).toEqual([]);
    expect(result.current.busy).toBe(true);
    expect(mockSearch.mock.calls[1][0]).toEqual({ query: "small town", limit: 20 });
  });

  it("keeps prior hits through an error, supports retry and reuses a cached search", async () => {
    mockSearch
      .mockResolvedValueOnce([{ title: "First" }])
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([{ title: "Second" }]);
    const { result, rerender } = renderHook(
      (text: string) => useSearchResults("shows", Boolean(text), text, text),
      { initialProps: "first" },
    );
    await waitFor(() => expect(result.current.query).toBe("first"));
    rerender("second");
    await waitFor(() => expect(result.current.error?.message).toBe("offline"));
    expect(result.current.query).toBe("first");
    act(() => { result.current.retry(); });
    await waitFor(() => expect(result.current.query).toBe("second"));
    rerender("");
    expect(result.current.rows).toEqual([]);
    rerender("first");
    await waitFor(() => expect(result.current.rows).toEqual([{ title: "First" }]));
    expect(mockSearch).toHaveBeenCalledTimes(3);
  });
});
