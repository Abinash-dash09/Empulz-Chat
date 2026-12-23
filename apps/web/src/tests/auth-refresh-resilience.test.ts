import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../lib/api-client";
import { useAuthStore } from "../stores/auth";

describe("Auth Refresh Cold-Start Resilience", () => {
  beforeEach(() => {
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

  it("does not log the user out on 503 during bootstrap()", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Service Unavailable", { status: 503 })),
    );

    await useAuthStore.getState().bootstrap();
    expect(useAuthStore.getState().status).toBe("authed");
    expect(useAuthStore.getState().accessToken).toBe("existing-token");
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

  it("does not log the user out when POST /integrations/google/sync returns 409 GOOGLE_RECONNECT_REQUIRED", async () => {
    const fetchMock = vi.fn(async () =>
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
