import { beforeEach, expect, it, jest } from "@jest/globals";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";

const mockSave = jest.fn(async (_args: unknown) => {});
jest.mock("../../lib/plotlist/react", () => ({
  useMutation: () => ({ withOptimisticUpdate: () => mockSave }),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("../../components/NativeGlass", () => ({
  GlassSurface: require("react-native").View,
}));
jest.mock("../../components/StarRating", () => ({ StarRating: () => null }));

import { LogWatchSheet, type LogWatchScope } from "../../components/LogWatchSheet";

function open(resolveProgress: NonNullable<LogWatchScope["resolveProgress"]>) {
  render(
    <LogWatchSheet
      showId="show"
      showTitle="A show"
      visible
      onClose={jest.fn()}
      scopes={[
        { key: "all", label: "Entire show", alreadyWatched: false },
        { key: "s7", seasonNumber: 7, label: "Season 7", alreadyWatched: false, resolveProgress },
      ]}
    />,
  );
}
beforeEach(() => { mockSave.mockClear(); });

it("checks only the requested season, blocks early saves and keeps the draft on retry", async () => {
  const markEpisodes = [{ episodeNumber: 8 }, { episodeNumber: 9 }];
  const resolve = jest.fn(async () => ({ alreadyWatched: false, markEpisodes }))
    .mockRejectedValueOnce(new Error("timeout"));
  open(resolve);
  expect(resolve).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByPlaceholderText(/Anything you want/), "Great finale");
  fireEvent.press(screen.getByLabelText("Season 7"));
  fireEvent.press(screen.getByLabelText("Save entry"));
  expect(mockSave).not.toHaveBeenCalled();
  fireEvent.press(await screen.findByLabelText("Retry"));
  await screen.findByText("Also marks 2 episodes as watched");
  fireEvent.press(screen.getByLabelText("Save entry"));
  await waitFor(() => expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({
    markEpisodes, seasonNumber: 7, note: "Great finale",
  })));
});

it("ignores late progress when a different scope is now selected", async () => {
  let finish!: () => void;
  open(() => new Promise((resolve) => {
    finish = () => resolve({ alreadyWatched: true });
  }));
  fireEvent.press(screen.getByLabelText("Season 7"));
  fireEvent.press(screen.getByLabelText("Entire show"));
  await act(async () => finish());
  fireEvent.press(screen.getByLabelText("Save entry"));
  await waitFor(() => expect(mockSave).toHaveBeenCalledWith({ showId: "show", isRewatch: false }));
});

it("offers a diary-only choice after a failed lookup", async () => {
  open(async () => { throw new Error("offline"); });
  fireEvent.press(screen.getByLabelText("Season 7"));
  fireEvent.press(await screen.findByLabelText("Diary only"));
  fireEvent.press(screen.getByLabelText("Save entry"));
  await waitFor(() => expect(mockSave).toHaveBeenCalledWith({
    showId: "show", seasonNumber: 7, isRewatch: false,
  }));
});
