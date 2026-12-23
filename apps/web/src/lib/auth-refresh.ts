import { API_BASE_URL } from "./env";
import { useAuthStore } from "../stores/auth";

export interface RefreshAttemptResult {
  token: string | null;
  unauthorized: boolean;
}

const REFRESH_TIMEOUT_MS = 75_000;
const REFRESH_LOCK_NAME = "empulz_auth_refresh";
const REFRESH_CHANNEL_NAME = "empulz_auth";
const SHARED_REFRESH_MAX_AGE_MS = 5_000;

let singleFlightRefreshPromise: Promise<RefreshAttemptResult> | null = null;
let lastSharedRefresh: { token: string; at: number } | null = null;
let broadcastChannel: BroadcastChannel | null = null;
let broadcastListenerAttached = false;

function getAuthBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") {
    return null;
  }
  if (!broadcastChannel) {
    broadcastChannel = new BroadcastChannel(REFRESH_CHANNEL_NAME);
  }
  if (!broadcastListenerAttached) {
    broadcastListenerAttached = true;
    broadcastChannel.addEventListener("message", (event: MessageEvent) => {
      const payload = event.data as { type?: string; token?: string; at?: number } | undefined;
      if (
        payload?.type === "REFRESH_SUCCESS" &&
        typeof payload.token === "string" &&
        payload.token.length > 0 &&
        typeof payload.at === "number"
      ) {
        lastSharedRefresh = { token: payload.token, at: payload.at };
        useAuthStore.getState().setAccessToken(payload.token);
      } else if (payload?.type === "REFRESH_UNAUTHORIZED") {
        lastSharedRefresh = null;
      }
    });
  }
  return broadcastChannel;
}

// Initialize listener at module load so background tabs receive refresh updates.
getAuthBroadcastChannel();

async function withCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request(REFRESH_LOCK_NAME, fn);
  }
  return fn();
}

async function performRefreshRequest(): Promise<RefreshAttemptResult> {
  if (lastSharedRefresh && Date.now() - lastSharedRefresh.at < SHARED_REFRESH_MAX_AGE_MS) {
    const sharedToken = lastSharedRefresh.token;
    lastSharedRefresh = null;
    useAuthStore.getState().setAccessToken(sharedToken);
    return { token: sharedToken, unauthorized: false };
  }

  const channel = getAuthBroadcastChannel();
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });

    if (res.status === 401 || res.status === 403) {
      lastSharedRefresh = null;
      channel?.postMessage({ type: "REFRESH_UNAUTHORIZED" });
      return { token: null, unauthorized: true };
    }

    if (!res.ok) {
      return { token: null, unauthorized: false };
    }

    const data = (await res.json()) as { accessToken?: unknown };
    const newToken = data.accessToken;
    if (typeof newToken === "string" && newToken.length > 0) {
      const now = Date.now();
      useAuthStore.getState().setAccessToken(newToken);
      channel?.postMessage({
        type: "REFRESH_SUCCESS",
        token: newToken,
        at: now,
      });
      return { token: newToken, unauthorized: false };
    }

    return { token: null, unauthorized: false };
  } catch {
    return { token: null, unauthorized: false };
  }
}

/**
 * Coordinates token refresh across both same-tab callers (React StrictMode
 * double-bootstrap + apiClient 401 retries) and concurrent browser tabs.
 */
export async function attemptTokenRefresh(): Promise<RefreshAttemptResult> {
  if (singleFlightRefreshPromise) {
    return singleFlightRefreshPromise;
  }

  singleFlightRefreshPromise = withCrossTabLock(performRefreshRequest).finally(() => {
    singleFlightRefreshPromise = null;
  });

  return singleFlightRefreshPromise;
}

export function resetRefreshCoordinationForTests(): void {
  singleFlightRefreshPromise = null;
  lastSharedRefresh = null;
  broadcastChannel = null;
  broadcastListenerAttached = false;
}
