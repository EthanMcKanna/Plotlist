import { afterAll, afterEach, beforeAll, expect, it, jest } from "@jest/globals";
import { notifyManager } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";

jest.mock("../lib/api/session", () => ({ getViewerGeneration: () => 1 }));
const mockWrite = jest.fn<() => Promise<unknown>>();
const mockRead = jest.fn<() => Promise<unknown>>();
const mockAction = jest.fn<(fn: unknown, args?: unknown) => Promise<unknown>>();
jest.mock("../lib/plotlist/rpc", () => ({
  callQuery: () => mockRead(),
  callMutation: () => mockWrite(),
  callAction: (fn: unknown, args: unknown) => mockAction(fn, args),
}));
jest.mock("../lib/plotlist/auth", () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));

import { queryClient } from "../lib/queryClient";
import { api } from "../lib/plotlist/api";
import { useMutation, useQuery } from "../lib/plotlist/react";
import { fetchCatchupBrief } from "../lib/plotlist/catchup";

// Deliver TanStack notifications in the act() that caused them.
beforeAll(() => notifyManager.setScheduler(callback => callback()));
afterAll(() => notifyManager.setScheduler(callback => setTimeout(callback, 0)));
afterEach(() => {
  queryClient.clear();
  jest.clearAllMocks();
});

function seed(name: string, showId?: string, kind = "query") {
  const key = ["plotlist-rpc", kind, name, showId ? { showId } : {}];
  queryClient.setQueryData(key, { seeded: true });
  return () => queryClient.getQueryState(key)?.isInvalidated;
}

it("expires affected details and aggregate tracking data, leaving catalog and other shows warm", async () => {
  const affected = [
    seed("episodeProgress:getProgressForShow", "a"),
    seed("watchStates:getForShow", "a"),
    seed("watchLogs:listForShow", "a"),
    seed("watchStates:listForUserDetailed", undefined, "paginated"),
    seed("users:me"),
    seed("users:profile"),
    seed("episodeProgress:getContinue"),
    seed("episodeProgress:getUpNext"),
    seed("watchStats:getInsights"),
    seed("releaseCalendar:getSchedule"),
    seed("catchup:getBrief", "a", "action"),
    seed("embeddings:searchMemory", undefined, "action"),
  ];
  const retained = [
    seed("watchStates:getForShow", "b"),
    seed("watchLogs:listForShow", "b"),
    seed("episodeProgress:getProgressForShow", "b"),
    seed("catchup:getBrief", "b", "action"),
    seed("users:getShowsById"),
    seed("embeddings:searchByVibe", undefined, "action"),
    seed("users:search"),
    seed("users:suggested"),
    seed("shows:get", "a"),
    seed("shows:getImdbRatings", "a", "action"),
    seed("shows:getSeasonDetails", "a", "action"),
    seed("shows:getExtendedDetails", "a", "action"),
    seed("shows:getHomeCatalog", undefined, "action"),
  ];
  const { result } = renderHook(() => useMutation(api.episodeProgress.toggleEpisode));
  await act(async () => { await result.current({ showId: "a" }); });
  expect(affected.map(check => check())).toEqual(affected.map(() => true));
  expect(retained.map(check => check())).toEqual(retained.map(() => false));
});

it("reconciles one burst of writes once, including the first show when the last tap fails", async () => {
  const a = seed("episodeProgress:getProgressForShow", "a");
  const b = seed("episodeProgress:getProgressForShow", "b");
  const c = seed("episodeProgress:getProgressForShow", "c");
  seed("users:me");
  mockRead.mockResolvedValue({ updated: true });
  const { result } = renderHook(() => {
    useQuery(api.users.me);
    return useMutation(api.episodeProgress.toggleEpisode).withOptimisticUpdate(() => {});
  });
  let reject!: () => void;
  mockWrite.mockResolvedValueOnce({}).mockImplementationOnce(() => new Promise((_, fail) => {
    reject = () => fail(new Error("offline"));
  }));
  await act(async () => {
    const first = result.current({ showId: "a" });
    const second = result.current({ showId: "b" });
    await first;
    expect(mockRead).not.toHaveBeenCalled();
    reject();
    await expect(second).rejects.toThrow("offline");
  });
  expect(mockRead).toHaveBeenCalledTimes(1);
  expect([a(), b(), c()]).toEqual([true, true, false]);
});

it("shares one brief and reuses its session after a season log changes the spoiler boundary", async () => {
  mockAction.mockResolvedValueOnce({ sessionId: "session", stop: 4 })
    .mockResolvedValueOnce({ sessionId: "session", stop: 5 });
  const [one, two] = await Promise.all([fetchCatchupBrief("a"), fetchCatchupBrief("a")]);
  expect(two).toEqual(one);
  await fetchCatchupBrief("a");
  expect(mockAction).toHaveBeenCalledTimes(1);
  const { result } = renderHook(() => useMutation(api.watchLogs.logWatch));
  await act(async () => { await result.current({ showId: "a" }); });
  expect(await fetchCatchupBrief("a")).toMatchObject({ stop: 5 });
  expect(mockAction).toHaveBeenLastCalledWith(api.catchup.getBrief, { showId: "a", sessionId: "session" });
});

it("does not reuse a story or session token after clearing viewer data", async () => {
  mockAction.mockResolvedValueOnce({ sessionId: "old" }).mockResolvedValueOnce({ sessionId: "new" });
  await fetchCatchupBrief("a");
  queryClient.clear();
  await expect(fetchCatchupBrief("a")).resolves.toMatchObject({ sessionId: "new" });
  expect(mockAction).toHaveBeenLastCalledWith(api.catchup.getBrief, { showId: "a", sessionId: undefined });
});

it("isolates earlier recaps and shares only the same show's signed session", async () => {
  const early = { seasonNumber: 1, episodeNumber: 3 };
  const late = { seasonNumber: 2, episodeNumber: 6 };
  mockAction.mockResolvedValueOnce({ sessionId: "session", stop: late })
    .mockResolvedValueOnce({ sessionId: "session", stop: early })
    .mockResolvedValueOnce({ sessionId: "other", stop: early });
  await fetchCatchupBrief("a", late);
  expect(await fetchCatchupBrief("a", early)).toMatchObject({ stop: early });
  expect(mockAction).toHaveBeenLastCalledWith(api.catchup.getBrief, { ...early, showId: "a", sessionId: "session" });
  expect(await fetchCatchupBrief("a", late)).toMatchObject({ stop: late });
  await fetchCatchupBrief("b", early);
  expect(mockAction).toHaveBeenLastCalledWith(api.catchup.getBrief, { ...early, showId: "b", sessionId: undefined });
  expect(mockAction).toHaveBeenCalledTimes(3);
});

it("refreshes the diary after review edits without fetching unrelated show logs", async () => {
  const diary = seed("watchLogs:listActivityForUser");
  const catalog = seed("users:suggested");
  const logs = seed("watchLogs:listForShow", "a");
  const { result } = renderHook(() => useMutation(api.reviews.create));
  await act(async () => { await result.current({ showId: "a" }); });
  expect([diary(), catalog(), logs()]).toEqual([true, false, false]);
});
