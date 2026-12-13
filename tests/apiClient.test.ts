import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const freshSession = {
  accessToken: "access-old",
  refreshToken: "refresh-old",
  accessTokenExpiresAt: Date.now() + 60_000,
  refreshTokenExpiresAt: Date.now() + 60_000,
};

const expiringSession = {
  ...freshSession,
  accessTokenExpiresAt: Date.now() - 1,
};

const nextSession = {
  accessToken: "access-new",
  refreshToken: "refresh-new",
  accessTokenExpiresAt: Date.now() + 60_000,
  refreshTokenExpiresAt: Date.now() + 60_000,
};

type TestSession = typeof freshSession;

describe("api client session refresh", () => {
  const getStoredSession = jest.fn<() => Promise<TestSession | null>>();
  const setStoredSession = jest.fn<() => Promise<void>>();
  const clearStoredSession = jest.fn<() => Promise<void>>();
  const fetchMock = jest.fn<() => Promise<Response>>();

  beforeEach(() => {
    jest.resetModules();
    getStoredSession.mockReset();
    setStoredSession.mockReset().mockResolvedValue(undefined);
    clearStoredSession.mockReset().mockResolvedValue(undefined);
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;

    jest.doMock("../lib/api/session", () => ({
      clearStoredSession,
      getStoredSession,
      setStoredSession,
    }));
    jest.doMock("../lib/api/env", () => ({
      getApiBaseUrl: () => "http://api.test",
    }));
  });

  it("does not rotate a stored session while the access token is still fresh", async () => {
    getStoredSession.mockResolvedValue(freshSession);
    const { refreshSessionIfNeeded } = require("../lib/api/client") as typeof import("../lib/api/client");

    await expect(refreshSessionIfNeeded()).resolves.toBe(freshSession);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(setStoredSession).not.toHaveBeenCalled();
  });

  it("shares one refresh request across concurrent callers", async () => {
    getStoredSession.mockResolvedValue(expiringSession);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => nextSession,
    } as Response);
    const { refreshSessionIfNeeded } = require("../lib/api/client") as typeof import("../lib/api/client");

    await expect(
      Promise.all([refreshSessionIfNeeded(), refreshSessionIfNeeded()])
    ).resolves.toEqual([nextSession, nextSession]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(setStoredSession).toHaveBeenCalledTimes(1);
    expect(setStoredSession).toHaveBeenCalledWith(nextSession);
  });

  it("clears the stored session when refresh returns 401", async () => {
    getStoredSession.mockResolvedValue(expiringSession);
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: "expired" } }),
    } as Response);
    const { refreshSessionIfNeeded } = require("../lib/api/client") as typeof import("../lib/api/client");

    await expect(refreshSessionIfNeeded()).rejects.toThrow();
    expect(clearStoredSession).toHaveBeenCalledTimes(1);
  });

  it("bounds a stalled refresh, keeps the login, and allows a new attempt", async () => {
    jest.useFakeTimers();
    try {
      getStoredSession.mockResolvedValue(expiringSession);
      fetchMock.mockImplementationOnce((...args: unknown[]) =>
        new Promise((_, reject) => {
          const init = args[1] as RequestInit;
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      ).mockResolvedValueOnce({ ok: true, json: async () => nextSession } as Response);
      const { refreshSessionIfNeeded } = require("../lib/api/client") as typeof import("../lib/api/client");
      const failed = expect(refreshSessionIfNeeded()).rejects.toThrow("aborted");
      await jest.advanceTimersByTimeAsync(10_001);
      await failed;
      expect(clearStoredSession).not.toHaveBeenCalled();
      await expect(refreshSessionIfNeeded()).resolves.toBe(nextSession);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([200, 401])("ignores an old viewer's late %i response on an account switch", async (status) => {
    getStoredSession.mockResolvedValueOnce(expiringSession).mockResolvedValue(freshSession);
    fetchMock.mockResolvedValue({
      ok: status === 200, status, json: async () => nextSession,
    } as Response);
    const { refreshSessionIfNeeded } = require("../lib/api/client") as typeof import("../lib/api/client");
    if (status === 200) await expect(refreshSessionIfNeeded()).resolves.toBeNull();
    else await expect(refreshSessionIfNeeded()).rejects.toThrow();
    expect(clearStoredSession).not.toHaveBeenCalled();
    expect(setStoredSession).not.toHaveBeenCalled();
  });

  it("preserves the stored session when refresh fails with a transient 5xx", async () => {
    getStoredSession.mockResolvedValue(expiringSession);
    fetchMock.mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ error: { message: "bad gateway" } }),
    } as Response);
    const { refreshSessionIfNeeded } = require("../lib/api/client") as typeof import("../lib/api/client");

    await expect(refreshSessionIfNeeded()).rejects.toThrow();
    expect(clearStoredSession).not.toHaveBeenCalled();
  });
});
