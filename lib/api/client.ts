import { Platform } from "react-native";
import { getApiBaseUrl } from "./env";
import {
  clearStoredSession,
  getStoredSession,
  getViewerGeneration,
  setStoredSession,
  type StoredSession,
} from "./session";

type ApiErrorPayload = {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
};

export class PlotlistApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(status: number, code: string | undefined, message: string, details?: unknown) {
    super(message);
    this.name = "PlotlistApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Message for errors the server wrote for the user to read (moderation
 * rejections); null for everything else so callers keep their generic copy.
 */
export function getUserFacingApiErrorMessage(error: unknown): string | null {
  if (error instanceof PlotlistApiError && error.code === "content_flagged") {
    return error.message;
  }
  return null;
}

async function parseError(response: Response) {
  const payload = (await response.json().catch(() => ({}))) as ApiErrorPayload;
  throw new PlotlistApiError(
    response.status,
    payload.error?.code,
    payload.error?.message ?? `Request failed with ${response.status}`,
    payload.error?.details,
  );
}

let refreshing: { session: StoredSession; promise: Promise<StoredSession | null> } | null = null;

export async function refreshSessionIfNeeded() {
  const session = await getStoredSession();
  if (!session) {
    return null;
  }

  if (session.accessTokenExpiresAt > Date.now() + 30_000) {
    return session;
  }

  if (session.refreshTokenExpiresAt <= Date.now()) {
    // An inactive tab can wake up after another tab has renewed or switched.
    if (await getStoredSession(true) === session) await clearStoredSession();
    return null;
  }

  if (refreshing?.session === session) return refreshing.promise;

  const promise = coordinateRefresh(session).finally(() => {
    if (refreshing?.session === session) refreshing = null;
  });
  refreshing = { session, promise };
  return promise;
}

async function coordinateRefresh(session: StoredSession) {
  // Cover both the wait for another browser tab and the actual request.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const locks = Platform.OS === "web" && typeof navigator !== "undefined" ? navigator.locks : null;
    if (!locks) return await refreshStoredSession(session, controller.signal);
    const generation = getViewerGeneration();
    return await locks.request("plotlist-session-refresh", { signal: controller.signal }, async () => {
      // A sibling may have rotated while we were queued. Only reuse a
      // replacement from the same login, never replay a different viewer's write.
      const current = await getStoredSession(true);
      if (getViewerGeneration() !== generation) return null;
      if (!current || current.accessTokenExpiresAt > Date.now() + 30_000) return current;
      return await refreshStoredSession(current, controller.signal);
    });
  } finally {
    clearTimeout(timer);
  }
}

async function refreshStoredSession(session: StoredSession, signal: AbortSignal) {
  const webGeneration = Platform.OS === "web" ? getViewerGeneration() : undefined;
  const response = await fetch(`${getApiBaseUrl()}/api/auth/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
    signal,
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      const current = await getStoredSession(true);
      if (current === session) {
        await clearStoredSession();
      } else if (webGeneration !== undefined && webGeneration === getViewerGeneration() &&
        current && current.accessTokenExpiresAt > Date.now() + 30_000) {
        // Browsers without Web Locks can still recover a sibling's rotation.
        return current;
      }
    }
    await parseError(response);
  }

  const nextSession = (await response.json()) as StoredSession;
  if (await getStoredSession(true) !== session) return null;
  await setStoredSession(nextSession);
  return nextSession;
}

export async function apiRequest<TResponse>(
  path: string,
  init: RequestInit & { authenticate?: boolean } = {},
) {
  const authenticate = init.authenticate ?? true;
  const session = authenticate ? await refreshSessionIfNeeded() : null;
  const headers = new Headers(init.headers);

  if (!headers.has("content-type") && init.body) {
    headers.set("content-type", "application/json");
  }

  if (session?.accessToken) {
    headers.set("authorization", `Bearer ${session.accessToken}`);
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    await parseError(response);
  }

  return (await response.json()) as TResponse;
}

export const authApi = {
  async startVerification(phone: string) {
    return await apiRequest<{ ok: boolean; phone: string }>("/api/auth/start-verification", {
      method: "POST",
      body: JSON.stringify({ phone }),
      authenticate: false,
    });
  },
  async appleSignIn(payload: {
    identityToken: string;
    rawNonce?: string;
    fullName?: { givenName?: string | null; familyName?: string | null } | null;
  }) {
    const session = await apiRequest<
      StoredSession & {
        user: Record<string, unknown>;
      }
    >("/api/auth/apple", {
      method: "POST",
      body: JSON.stringify(payload),
      authenticate: false,
    });

    await setStoredSession(session, "login");
    return session;
  },
  async verify(phone: string, code: string) {
    const session = await apiRequest<
      StoredSession & {
        user: Record<string, unknown>;
      }
    >("/api/auth/verify", {
      method: "POST",
      body: JSON.stringify({ phone, code }),
      authenticate: false,
    });

    await setStoredSession(session, "login");
    return session;
  },
  async logout() {
    const session = await getStoredSession(true);
    const generation = getViewerGeneration();
    if (!session) return;
    if (session.refreshToken) {
      await apiRequest<{ ok: boolean }>("/api/auth/logout", {
        method: "POST",
        body: JSON.stringify({ refreshToken: session.refreshToken }),
        authenticate: false,
      }).catch(() => undefined);
    }
    // A new login can finish before a slow logout request returns.
    await getStoredSession(true);
    if (generation === getViewerGeneration()) await clearStoredSession();
  },
};
