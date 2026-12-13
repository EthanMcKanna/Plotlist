import { describe, expect, it } from "@jest/globals";

import {
  episodePage,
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
