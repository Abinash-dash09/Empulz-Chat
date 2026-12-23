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
});
