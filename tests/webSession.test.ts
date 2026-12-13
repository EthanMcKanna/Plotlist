import { afterEach, beforeEach, expect, it, jest } from "@jest/globals";

const values = new Map<string, string>();
const listeners = new Set<(event: { key: string }) => void>();
const original = new Map(
  ["window", "navigator", "crypto", "fetch"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
};
function install(key: string, value: unknown) {
  Object.defineProperty(globalThis, key, { configurable: true, value });
}

function tab() {
  jest.resetModules();
  const session = require("../lib/api/session") as typeof import("../lib/api/session");
  const client = require("../lib/api/client") as typeof import("../lib/api/client");
  return { ...session, ...client };
}

function credentials(id: string, expired = false) {
  return {
    accessToken: "access-" + id, refreshToken: "refresh-" + id,
    accessTokenExpiresAt: Date.now() + (expired ? -1 : 60000),
    refreshTokenExpiresAt: Date.now() + 120000,
  };
}

beforeEach(() => {
  values.clear();
  listeners.clear();
  let id = 0;
  let queue: Promise<unknown> = Promise.resolve();
  install("window", {
    localStorage: storage,
    addEventListener: (_: string, listener: (event: { key: string }) => void) => listeners.add(listener),
  });
  install("crypto", { randomUUID: () => String(++id) });
  install("navigator", {
    locks: {
      request: (_: string, _options: unknown, fn: () => Promise<unknown>) => {
        const job = queue.then(fn);
        queue = job.catch(() => undefined);
        return job;
      },
    },
  });
  jest.doMock("react-native", () => ({ Platform: { OS: "web" } }));
  jest.doMock("../lib/api/env", () => ({ getApiBaseUrl: () => "http://api.test" }));
  jest.doMock("../lib/authStorage", () => ({ authStorage: storage }));
});

afterEach(() => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

it("uses a single rotation for two tabs even before the storage event arrives", async () => {
  const first = tab();
  await first.setStoredSession(credentials("old", true), "login");
  const second = tab();
  const initial = await second.getStoredSession();
  expect(initial?.accessToken).toBe("access-old");
  const generation = second.getViewerGeneration();
  const next = credentials("next");
  const fetch = jest.fn(async () => ({ ok: true, json: async () => next }));
  install("fetch", fetch);
  expect(await Promise.all([first.refreshSessionIfNeeded(), second.refreshSessionIfNeeded()]))
    .toEqual([next, next]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(second.getViewerGeneration()).toBe(generation);
});

it("drops stale in-memory work on a sibling sign-out without deleting a newer login", async () => {
  const first = tab();
  await first.setStoredSession(credentials("first"), "login");
  const second = tab();
  await second.getStoredSession();
  const cleared = jest.fn();
  const generation = second.getViewerGeneration();
  second.subscribeToSessionCleared(cleared);
  await first.clearStoredSession();
  await first.setStoredSession(credentials("other"), "login");
  for (const listener of listeners) listener({ key: "__plotlistApiRefreshToken" });
  expect(cleared).toHaveBeenCalledTimes(1);
  expect(second.getViewerGeneration()).toBeGreaterThan(generation);
  expect(await second.getStoredSession()).toBeNull();
  await second.clearStoredSession();
  expect((await first.getStoredSession())?.accessToken).toBe("access-other");
  expect(storage.getItem("__plotlistApiAccessToken")).toBe("access-other");
});

it("reuses a sibling rotation on a late 401 when Web Locks are unavailable", async () => {
  install("navigator", {});
  const first = tab();
  await first.setStoredSession(credentials("old", true), "login");
  const second = tab();
  await second.getStoredSession();
  const next = credentials("new");
  install("fetch", async () => {
    await first.setStoredSession(next);
    return { ok: false, status: 401, json: async () => ({}) };
  });
  expect(await second.refreshSessionIfNeeded()).toEqual(next);
  expect(storage.getItem("__plotlistApiRefreshToken")).toBe("refresh-new");
});

it.each([200, 401])("an old tab's delayed %i cannot replace or clear a sibling login", async (status) => {
  const first = tab();
  await first.setStoredSession(credentials("old", true), "login");
  const second = tab();
  await second.getStoredSession();
  install("fetch", async () => {
    await first.setStoredSession(credentials("other"), "login");
    return { ok: status === 200, status, json: async () => credentials("late") };
  });
  const result = second.refreshSessionIfNeeded();
  if (status === 200) await expect(result).resolves.toBeNull();
  else await expect(result).rejects.toThrow();
  expect(await second.getStoredSession()).toBeNull();
  expect(storage.getItem("__plotlistApiRefreshToken")).toBe("refresh-other");
});
