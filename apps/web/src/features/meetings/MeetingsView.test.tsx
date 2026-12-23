import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MeetingsView } from "./MeetingsView";

function makeJsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => data,
  } as Response;
}

function renderView() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MeetingsView
        workspaceId="ws-1"
        workspaceName="Empulz Core"
        backChannelName="general"
        onBackToChannel={() => {}}
        onOpenMobileSidebar={() => {}}
        mobileSidebarOpen={false}
      />
    </QueryClientProvider>,
  );
}

describe("MeetingsView", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows Connect Google Calendar when not connected (and never fake meetings)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        makeJsonResponse({
          connected: false,
          accessExpired: false,
          syncError: null,
          lastSyncedAt: null,
          rateLimited: false,
          events: [],
        }),
      ),
    );

    renderView();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Connect Google Calendar" })).toBeInTheDocument();
    });
    expect(screen.queryByText("Client Architecture Presentation")).not.toBeInTheDocument();
  });

  it("shows Reconnect and cached events when access is expired", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        makeJsonResponse({
          connected: true,
          accessExpired: true,
          syncError: "Google Calendar access expired. Please reconnect.",
          lastSyncedAt: null,
          rateLimited: false,
          events: [
            {
              id: "ev-1",
              connectionId: "conn-1",
              googleEventId: "g-1",
              summary: "Saved Design Review",
              description: null,
              location: null,
              meetingLink: "https://meet.google.com/abc-defg-hij",
              startTime: new Date(Date.now() + 3600_000).toISOString(),
              endTime: new Date(Date.now() + 7200_000).toISOString(),
              isAllDay: false,
              status: "confirmed",
              attendees: [],
              reminderSentAt: null,
              lastDigestDate: null,
            },
          ],
        }),
      ),
    );

    renderView();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
    });
    expect(screen.getByText("Saved Design Review")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Join/i })).toHaveAttribute(
      "href",
      "https://meet.google.com/abc-defg-hij",
    );
  });

  it("renders all-day events, empty state, and manual Refresh button", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        makeJsonResponse({
          connected: true,
          accessExpired: false,
          syncError: null,
          lastSyncedAt: new Date().toISOString(),
          rateLimited: false,
          events: [
            {
              id: "ev-all",
              connectionId: "conn-1",
              googleEventId: "g-all",
              summary: "All-Hands Offsite",
              description: null,
              location: null,
              meetingLink: null,
              startTime: "2026-12-23T00:00:00.000Z",
              endTime: "2026-12-24T00:00:00.000Z",
              isAllDay: true,
              status: "confirmed",
              attendees: [],
              reminderSentAt: null,
              lastDigestDate: null,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(makeJsonResponse({ ok: true }))
      .mockResolvedValueOnce(
        makeJsonResponse({
          connected: true,
          accessExpired: false,
          syncError: null,
          lastSyncedAt: new Date().toISOString(),
          rateLimited: false,
          events: [],
        }),
      );

    vi.stubGlobal("fetch", fetchMock);

    renderView();
    await waitFor(() => {
      expect(screen.getByText("All-Hands Offsite")).toBeInTheDocument();
    });
    expect(screen.getByText(/All day/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Refresh/i }));
    await waitFor(() => {
      expect(screen.getByText("No upcoming meetings")).toBeInTheDocument();
    });
  });
});
