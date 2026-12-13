import { Platform } from "react-native";
import { authStorage } from "../authStorage";

// A browser login keeps this non-secret marker across rotations. It changes
// on sign-in, so an old tab cannot adopt credentials for a different viewer.
const LOGIN_KEY = "__plotlistApiLogin";
let login: string | null = null;
let shared = false;

function browserStorage() {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const ACCESS_TOKEN_KEY = "__plotlistApiAccessToken";
const REFRESH_TOKEN_KEY = "__plotlistApiRefreshToken";
const ACCESS_TOKEN_EXPIRES_AT_KEY = "__plotlistApiAccessTokenExpiresAt";
const REFRESH_TOKEN_EXPIRES_AT_KEY = "__plotlistApiRefreshTokenExpiresAt";

export type StoredSession = {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: number;
  refreshTokenExpiresAt: number;
};

const sessionClearedListeners = new Set<() => void>();
let memorySession: StoredSession | null = null;
// A token refresh keeps the same viewer. A sign-out or new login invalidates
// queued writes and optimistic snapshots that still belong to the old one.
let viewerGeneration = 0;
export function getViewerGeneration() {
  return viewerGeneration;
}
// Signed-out is memoized too — without this, every RPC while signed out
// re-did four keychain reads just to learn "still no session".
let sessionLoaded = false;
let pendingSessionRead: Promise<StoredSession | null> | null = null;

export function subscribeToSessionCleared(listener: () => void) {
  sessionClearedListeners.add(listener);
  return () => {
    sessionClearedListeners.delete(listener);
  };
}

function notifySessionCleared() {
  for (const listener of sessionClearedListeners) {
    listener();
  }
}

function forgetLocalSession() {
  viewerGeneration++;
  memorySession = null;
  sessionLoaded = true;
  shared = false;
}

function checkSharedSession() {
  const storage = browserStorage();
  if (!storage || !memorySession || !shared) return;
  const refreshToken = storage.getItem(REFRESH_TOKEN_KEY);
  if (!refreshToken || storage.getItem(LOGIN_KEY) !== login) {
    // Logout or a different login in another tab. Invalidate in-memory work
    // only. Removing persisted keys here would log out the other viewer.
    forgetLocalSession();
    notifySessionCleared();
    return;
  }
  if (refreshToken === memorySession.refreshToken) return;
  const accessToken = storage.getItem(ACCESS_TOKEN_KEY);
  const accessTokenExpiresAt = Number(storage.getItem(ACCESS_TOKEN_EXPIRES_AT_KEY));
  const refreshTokenExpiresAt = Number(storage.getItem(REFRESH_TOKEN_EXPIRES_AT_KEY));
  if (accessToken && accessTokenExpiresAt && refreshTokenExpiresAt) {
    memorySession = { accessToken, refreshToken, accessTokenExpiresAt, refreshTokenExpiresAt };
  }
}

if (Platform.OS === "web" && typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === LOGIN_KEY || event.key === REFRESH_TOKEN_KEY) {
      checkSharedSession();
    }
  });
}

export async function getStoredSession(recheckWeb = false): Promise<StoredSession | null> {
  if (recheckWeb) checkSharedSession();
  if (sessionLoaded) {
    return memorySession;
  }
  if (pendingSessionRead) {
    return await pendingSessionRead;
  }
  pendingSessionRead = readStoredSession().finally(() => {
    pendingSessionRead = null;
  });
  return await pendingSessionRead;
}

async function readStoredSession(): Promise<StoredSession | null> {
  const generation = viewerGeneration;
  const storage = browserStorage();
  const initialLogin = storage?.getItem(LOGIN_KEY) ?? null;
  const [accessToken, refreshToken, accessTokenExpiresAt, refreshTokenExpiresAt] =
    await Promise.all([
      authStorage.getItem(ACCESS_TOKEN_KEY),
      authStorage.getItem(REFRESH_TOKEN_KEY),
      authStorage.getItem(ACCESS_TOKEN_EXPIRES_AT_KEY),
      authStorage.getItem(REFRESH_TOKEN_EXPIRES_AT_KEY),
    ]);

  if (generation !== viewerGeneration) return memorySession;
  if (
    !accessToken ||
    !refreshToken ||
    !accessTokenExpiresAt ||
    !refreshTokenExpiresAt
  ) {
    sessionLoaded = true;
    memorySession = null;
    return null;
  }

  login = initialLogin;
  shared = Boolean(storage?.getItem(REFRESH_TOKEN_KEY));
  memorySession = {
    accessToken,
    refreshToken,
    accessTokenExpiresAt: Number(accessTokenExpiresAt),
    refreshTokenExpiresAt: Number(refreshTokenExpiresAt),
  };
  sessionLoaded = true;
  checkSharedSession();
  return memorySession;
}

// Kick the keychain read off at module load so it overlaps bundle eval and
// React's first mount instead of serializing behind them at boot.
void getStoredSession().catch(() => undefined);

export async function setStoredSession(session: StoredSession, source: "login" | "refresh" = "refresh") {
  if (!memorySession || source === "login") viewerGeneration++;
  const storage = browserStorage();
  if (storage && source === "login") {
    login = globalThis.crypto.randomUUID?.() ?? globalThis.crypto.getRandomValues(new Uint32Array(4)).join("-");
    storage.setItem(LOGIN_KEY, login);
  }
  shared = Boolean(storage);
  memorySession = session;
  sessionLoaded = true;
  await Promise.all([
    authStorage.setItem(ACCESS_TOKEN_KEY, session.accessToken),
    authStorage.setItem(
      ACCESS_TOKEN_EXPIRES_AT_KEY,
      String(session.accessTokenExpiresAt),
    ),
    authStorage.setItem(
      REFRESH_TOKEN_EXPIRES_AT_KEY,
      String(session.refreshTokenExpiresAt),
    ),
    // Other tabs observe this key as the commit point for a rotation.
    authStorage.setItem(REFRESH_TOKEN_KEY, session.refreshToken),
  ]);
}

export async function clearStoredSession() {
  const storage = browserStorage();
  // A late error boundary or logout completion may belong to a tab that
  // has already discarded the previous viewer's in-memory session.
  if (storage && storage.getItem(LOGIN_KEY) !== login && storage.getItem(REFRESH_TOKEN_KEY)) {
    checkSharedSession();
    return;
  }
  forgetLocalSession();
  storage?.removeItem(LOGIN_KEY);
  await Promise.all([
    authStorage.removeItem(ACCESS_TOKEN_KEY),
    authStorage.removeItem(REFRESH_TOKEN_KEY),
    authStorage.removeItem(ACCESS_TOKEN_EXPIRES_AT_KEY),
    authStorage.removeItem(REFRESH_TOKEN_EXPIRES_AT_KEY),
  ]);
  notifySessionCleared();
}
