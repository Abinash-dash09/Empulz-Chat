import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../lib/api-client";
import { attemptTokenRefresh, resetRefreshCoordinationForTests } from "../lib/auth-refresh";
import { useAuthStore } from "../stores/auth";

describe("Auth Refresh Cold-Start & Multi-Tab Resilience", () => {
  beforeEach(() => {
    resetRefreshCoordinationForTests();
    useAuthStore.setState({
      status: "authed",
      accessToken: "existing-token",
      user: {
        id: "u-1",
        email: "alice@example.com",
        displayName: "Alice",
        avatarUrl: null,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not log the user out on 503 or 400 during bootstrap()", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Service Unavailable", { status: 503 })),
    );

    await useAuthStore.getState().bootstrap();
    expect(useAuthStore.getState().status).toBe("authed");
    expect(useAuthStore.getState().accessToken).toBe("existing-token");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Bad Request", { status: 400 })),
    );

    await useAuthStore.getState().bootstrap();
    expect(useAuthStore.getState().status).toBe("authed");
    expect(useAuthStore.getState().accessToken).toBe("existing-token");
  });

  it("does not send Content-Type: application/json on bodyless /auth/refresh or /auth/logout", async () => {
    const calls: Array<{ url: string; headers: HeadersInit | undefined }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, headers: init?.headers });
        if (url.endsWith("/auth/refresh")) {
          return new Response(JSON.stringify({ accessToken: "tok-1" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/me")) {
          return new Response(
            JSON.stringify({
              user: {
                id: "u-1",
                email: "alice@example.com",
                displayName: "Alice",
                avatarUrl: null,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(null, { status: 204 });
      }),
    );

    await useAuthStore.getState().bootstrap();
    await useAuthStore.getState().logout();

    const refreshCall = calls.find((c) => c.url.endsWith("/auth/refresh"));
    const logoutCall = calls.find((c) => c.url.endsWith("/auth/logout"));
    expect(refreshCall).toBeDefined();
    expect(logoutCall).toBeDefined();

    const refreshHeaders = new Headers(refreshCall!.headers);
    const logoutHeaders = new Headers(logoutCall!.headers);
    expect(refreshHeaders.has("Content-Type")).toBe(false);
    expect(logoutHeaders.has("Content-Type")).toBe(false);
  });

  it("does not log the user out on network error during apiClient refresh retry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiClient("/workspaces")).rejects.toThrow();
    expect(useAuthStore.getState().status).toBe("authed");
  });

  it("logs the user out when /auth/refresh returns a real 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Unauthorized", { status: 401 })),
    );

    await useAuthStore.getState().bootstrap();
    expect(useAuthStore.getState().status).toBe("guest");
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it("keeps a new sign-in when an older session check answers 401 late", async () => {
    useAuthStore.setState({ status: "bootstrapping", accessToken: null, user: null });
    let answer!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );

    const check = useAuthStore.getState().bootstrap();
    await vi.waitFor(() => expect(answer).toBeDefined());
    useAuthStore.getState().setAuth("fresh-token", {
      id: "u-1",
      email: "alice@example.com",
      displayName: "Alice",
      avatarUrl: null,
    });
    answer(new Response("Unauthorized", { status: 401 }));
    await check;

    expect(useAuthStore.getState().status).toBe("authed");
    expect(useAuthStore.getState().accessToken).toBe("fresh-token");
  });

  it("deduplicates React StrictMode double bootstrap() and concurrent apiClient refresh into 1 request", async () => {
    let refreshCount = 0;
    let meCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/refresh")) {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 15));
          return new Response(JSON.stringify({ accessToken: "rotated-tok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/me")) {
          meCount += 1;
          return new Response(
            JSON.stringify({
              user: {
                id: "u-1",
                email: "alice@example.com",
                displayName: "Alice",
                avatarUrl: null,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }),
    );

    const [r1, r2, r3] = await Promise.all([
      useAuthStore.getState().bootstrap(),
      useAuthStore.getState().bootstrap(),
      attemptTokenRefresh(),
    ]);
    void r1;
    void r2;

    expect(refreshCount).toBe(1);
    expect(meCount).toBe(2);
    expect(r3.token).toBe("rotated-tok");
    expect(useAuthStore.getState().accessToken).toBe("rotated-tok");
  });

  it("coordinates two tabs via BroadcastChannel + navigator.locks without duplicate refresh HTTP calls", async () => {
    const listeners: Array<(ev: MessageEvent) => void> = [];
    class FakeBroadcastChannel {
      addEventListener(_type: string, cb: (ev: MessageEvent) => void) {
        listeners.push(cb);
      }
      postMessage(data: unknown) {
        for (const cb of listeners) {
          cb({ data } as MessageEvent);
        }
      }
    }
    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);

    let lockChain = Promise.resolve();
    vi.stubGlobal("navigator", {
      locks: {
        request: async <T>(_name: string, fn: () => Promise<T>): Promise<T> => {
          const prev = lockChain;
          let release!: () => void;
          lockChain = new Promise<void>((resolve) => {
            release = resolve;
          });
          await prev;
          try {
            return await fn();
          } finally {
            release();
          }
        },
      },
    });

    let refreshCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        refreshCount += 1;
        return new Response(JSON.stringify({ accessToken: "shared-tab-tok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const first = await attemptTokenRefresh();
    expect(first.token).toBe("shared-tab-tok");
    expect(refreshCount).toBe(1);

    // Second sequential tab call within SHARED_REFRESH_MAX_AGE_MS reuses shared token
    const second = await attemptTokenRefresh();
    expect(second.token).toBe("shared-tab-tok");
    expect(refreshCount).toBe(1);
  });

  it("does not log the user out when POST /integrations/google/sync returns 409 GOOGLE_RECONNECT_REQUIRED", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "GOOGLE_RECONNECT_REQUIRED",
              message: "Google Calendar access expired. Please reconnect.",
            },
          }),
          { status: 409, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      apiClient("/integrations/google/sync", { method: "POST", body: JSON.stringify({}) }),
    ).rejects.toMatchObject({ statusCode: 409, code: "GOOGLE_RECONNECT_REQUIRED" });
    expect(useAuthStore.getState().status).toBe("authed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
