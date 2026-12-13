import { describe, expect, it } from "@jest/globals";

import {
  episodePage,
  initialGuidePosition,
  SEASON_DETAILS_RATE_LIMIT_ERROR,
  getSeasonLoadErrorMessage,
} from "../lib/seasonGuide";

describe("seasonGuide helpers", () => {
  it("keeps very long seasons bounded and clamps pages after refresh", () => {
    expect(episodePage(25, 1)).toEqual({ page: 1, pages: 3, start: 12, end: 24 });
    expect(episodePage(25, 2).end).toBe(25);
    expect(episodePage(12, 2)).toEqual({ page: 0, pages: 1, start: 0, end: 12 });
    expect(episodePage(0, 0).end).toBe(0);
  });

  it("maps season rate limit errors to the friendly retry copy", () => {
    expect(
      getSeasonLoadErrorMessage(new Error(SEASON_DETAILS_RATE_LIMIT_ERROR)),
    ).toBe("Too many season requests. Try again in a moment.");
    expect(getSeasonLoadErrorMessage(new Error("boom"))).toBe(
      "Couldn't load episodes for this season.",
    );
  });
});

describe("initialGuidePosition", () => {
  const seasons = [
    { season_number: 1, episode_count: 12 },
    { season_number: 4, episode_count: 22, air_date: "2026-03-10" },
    { season_number: 5, episode_count: 8, air_date: "2026-03-11" },
  ];
  const available = (date?: string | null) => !!date && date <= "2026-03-10";
  const position = (seasonNumber: number, episodeNumber: number) => ({ seasonNumber, episodeNumber });

  it("honors a deep link, otherwise opens at the next episode in the latest regular season", () => {
    const progress = [position(4, 12), position(1, 3), position(0, 42)];
    expect(initialGuidePosition(seasons, progress, available, 1, 6)).toEqual(position(1, 6));
    expect(initialGuidePosition(seasons, progress, available, 8)).toEqual(position(4, 13));
    expect(initialGuidePosition(seasons, undefined, available)).toEqual(position(1, 1));
    expect(initialGuidePosition([], progress, available)).toBeNull();
  });

  it("crosses the finale boundary only once the next season has aired locally", () => {
    expect(initialGuidePosition(seasons, [position(1, 12)], available)).toEqual(position(4, 1));
    expect(initialGuidePosition(seasons, [position(4, 22)], available)).toEqual(position(4, 22));
    expect(initialGuidePosition(seasons, [position(5, 8)], available)).toEqual(position(5, 8));
  });
});
