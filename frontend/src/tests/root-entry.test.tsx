import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../lib/query-client";
import { AppRoutes } from "../routes";
import { useAuthStore } from "../stores/auth";

const isLanding = () => screen.queryByRole("heading", { name: /chat\. collaborate\./i });

function open(path: string) {
  const router = createMemoryRouter([{ path: "*", element: <AppRoutes /> }], {
    initialEntries: [path],
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe('Opening "/"', () => {
  beforeEach(() => {
    queryClient.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ workspaces: [] }), { status: 200 })),
    );
    useAuthStore.setState({
      status: "authed",
      accessToken: "token",
      user: { id: "u1", email: "a@b.com", displayName: "Alice", avatarUrl: null },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("signs a logged-in user out and shows the landing page", async () => {
    open("/");

    await waitFor(() => expect(useAuthStore.getState().status).toBe("guest"));
    expect(isLanding()).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/auth/logout"),
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("keeps the user signed in when the app itself navigates to /", async () => {
    const router = open("/status");
    await act(() => router.navigate("/"));

    await waitFor(() => expect(router.state.location.pathname).toBe("/onboarding"));
    expect(useAuthStore.getState().status).toBe("authed");
  });
});
