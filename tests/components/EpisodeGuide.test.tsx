import { describe, expect, it, jest } from "@jest/globals";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";

jest.mock("expo-image", () => ({
  Image: () => null,
}));

import { EpisodeGuide } from "../../components/EpisodeGuide";

describe("EpisodeGuide", () => {
  it("renders retry UI for failed season loads instead of empty-state copy", () => {
    render(
      <EpisodeGuide
        seasons={[
          {
            id: 1,
            name: "Season 1",
            season_number: 1,
            air_date: "2000-01-01",
            episode_count: 16,
          },
        ]}
        seasonDetailsByNumber={{}}
        seasonLoadStateByNumber={{ 1: "error" }}
        seasonLoadErrorByNumber={{
          1: "Too many season requests. Try again in a moment.",
        }}
        isAuthenticated
        watchedEpisodeSet={new Set()}
        myEpisodeRatingMap={new Map()}
        isEpisodeAvailable={() => true}
        onRequestSeason={jest.fn()}
        onRetrySeason={jest.fn()}
        onMarkSeasonWatched={jest.fn()}
        onUnmarkSeasonWatched={jest.fn()}
        onToggleEpisode={jest.fn()}
        onSelectEpisode={jest.fn()}
      />,
    );

    expect(screen.getByText("Too many season requests. Try again in a moment.")).toBeTruthy();
    expect(screen.getByText("Retry")).toBeTruthy();
    expect(screen.queryByText("No episodes found for this season.")).toBeNull();
  });
});

function guideProps() {
  const episodes = Array.from({ length: 13 }, (_, index) => ({
    id: index + 1,
    episodeNumber: index + 1,
    name: `Episode ${index + 1}`,
    airDate: index < 12 ? "2025-01-01" : "2030-12-31",
  }));
  return {
    seasons: [1, 2, 8].map((n) => ({ id: n, name: `Season ${n}`, season_number: n })),
    seasonDetailsByNumber: { 1: { episodes }, 2: { episodes: episodes.slice(0, 2) } },
    seasonLoadStateByNumber: {},
    seasonLoadErrorByNumber: {},
    isAuthenticated: true,
    watchedEpisodeSet: new Set(["S1E1"]),
    episodeLogCounts: new Map([["S1E1", 2]]),
    myEpisodeRatingMap: new Map([["S1E1", { rating: 4 }]]),
    imdbSeasonRatings: { 1: { averageRating: 8.2, episodes: [{ episodeNumber: 1, rating: 7.5 }] } },
    isEpisodeAvailable: (date?: string | null) => date === "2025-01-01",
    onRequestSeason: jest.fn(),
    onRetrySeason: jest.fn(),
    onMarkSeasonWatched: jest.fn(),
    onUnmarkSeasonWatched: jest.fn(),
    onToggleEpisode: jest.fn(),
    onSelectEpisode: jest.fn(),
  };
}

it("keeps row and watch actions separate and preserves both ratings and rewatch count", () => {
  const props = guideProps();
  render(<EpisodeGuide {...props} />);
  expect(screen.getByText("1 of 12 watched")).toBeTruthy();
  expect(screen.getByText("×2")).toBeTruthy();
  expect(screen.getByText("4")).toBeTruthy();
  expect(screen.getByText("7.5")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Unmark S1E1 watched"));
  expect(props.onToggleEpisode).toHaveBeenCalledWith(1, expect.objectContaining({ episodeNumber: 1 }));
  expect(props.onSelectEpisode).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText("Open S1E1: Episode 1"));
  expect(props.onSelectEpisode).toHaveBeenCalledWith("Season 1", 1, expect.objectContaining({ id: 1 }));
  expect(props.onToggleEpisode).toHaveBeenCalledTimes(1);
});

it("pages long seasons, skips unaired toggles, and requests the selected season directly", () => {
  const props = guideProps();
  render(<EpisodeGuide {...props} />);
  expect(screen.queryByText("Episode 13")).toBeNull();
  fireEvent.press(screen.getByLabelText("Mark Season 1 watched"));
  expect(props.onMarkSeasonWatched).toHaveBeenCalledWith(
    1,
    props.seasonDetailsByNumber[1].episodes.slice(0, 12).map((e) => ({
      episodeNumber: e.episodeNumber,
      title: e.name,
    })),
  );
  fireEvent.press(screen.getByLabelText("Next episodes"));
  expect(screen.getByText("Episode 13")).toBeTruthy();
  expect(screen.queryByLabelText("Mark S1E13 watched")).toBeNull();
  fireEvent.press(screen.getByLabelText("Jump to first unwatched episode, E2"));
  expect(screen.getByText("Episode 2")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Season 2"));
  expect(screen.getByLabelText("Mark S2E1 watched")).toBeTruthy();
  expect(screen.queryByLabelText("Next episodes")).toBeNull();
  fireEvent.press(screen.getByLabelText("Season 8"));
  expect(props.onRequestSeason).toHaveBeenLastCalledWith(8);
  expect(screen.getByLabelText("Loading episodes")).toBeTruthy();
  expect(screen.queryByText("Episode 1")).toBeNull();
});

it("keeps browsing available to guests without exposing watch controls", () => {
  render(<EpisodeGuide {...guideProps()} isAuthenticated={false} />);
  expect(screen.getByLabelText("Open S1E1: Episode 1")).toBeTruthy();
  expect(screen.queryByLabelText(/watched/)).toBeNull();
});

it("opens on the episode's actual page and keeps a manual selection through updates", () => {
  const props = guideProps();
  const initialPosition = { seasonNumber: 1, episodeNumber: 13 };
  const view = render(<EpisodeGuide {...props} initialPosition={initialPosition} />);
  expect(screen.getByText("Episode 13")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Season 2"));
  view.rerender(
    <EpisodeGuide {...props} initialPosition={initialPosition} watchedEpisodeSet={new Set(["S2E1"])} />,
  );
  expect(screen.getByLabelText("Unmark S2E1 watched")).toBeTruthy();
  expect(screen.queryByText("Episode 13")).toBeNull();
  expect(props.onRequestSeason).toHaveBeenCalledTimes(1);
});
