import { create } from "zustand";
import { API_BASE_URL } from "../lib/env";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  emailVerified?: boolean;
  createdAt?: string | Date;
}

export type AuthStatus = "bootstrapping" | "authed" | "guest";

export interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  accessToken: string | null;
  setAuth: (accessToken: string, user: AuthUser) => void;
  setUser: (user: AuthUser) => void;
  setAccessToken: (accessToken: string) => void;
  clearAuth: () => void;
  bootstrap: () => Promise<void>;
  logout: () => Promise<void>;
}

const BOOTSTRAP_TIMEOUT_MS = 75_000;

export const useAuthStore = create<AuthState>((set, get) => ({
  status: "bootstrapping",
  user: null,
  accessToken: null,

  setAuth: (accessToken: string, user: AuthUser) => {
    set({
      status: "authed",
      accessToken,
      user,
    });
  },

  setUser: (user: AuthUser) => {
    set({ user });
  },

  setAccessToken: (accessToken: string) => {
    set({ accessToken });
  },

  clearAuth: () => {
    set({
      status: "guest",
      accessToken: null,
      user: null,
    });
  },

  bootstrap: async () => {
    try {
      const refreshRes = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(BOOTSTRAP_TIMEOUT_MS),
      });

      if (refreshRes.status === 401 || refreshRes.status === 403) {
        get().clearAuth();
        return;
      }

      if (!refreshRes.ok) {
        // 5xx or transient gateway error (e.g. Render cold start) must not log the user out
        return;
      }

      const refreshData = await refreshRes.json();
      const token = refreshData.accessToken;
      if (!token || typeof token !== "string") {
        get().clearAuth();
        return;
      }

      const meRes = await fetch(`${API_BASE_URL}/me`, {
        method: "GET",
        credentials: "include",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(BOOTSTRAP_TIMEOUT_MS),
      });

      if (meRes.status === 401 || meRes.status === 403) {
        get().clearAuth();
        return;
      }

      if (!meRes.ok) {
        return;
      }

      const meData = await meRes.json();
      if (meData?.user) {
        get().setAuth(token, meData.user);
      } else {
        get().clearAuth();
      }
    } catch {
      // Network error or timeout (e.g. Render cold start) must not log the user out
    }
  },

  logout: async () => {
    try {
      const token = get().accessToken;
      await fetch(`${API_BASE_URL}/auth/logout`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch {
      // Always clear in-memory credentials even if network fails
    } finally {
      get().clearAuth();
    }
  },
}));
