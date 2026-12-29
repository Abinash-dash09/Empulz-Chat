import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChannelSidebar } from "../components/workspace/channel-sidebar";
import { MessageComposer } from "../components/messages/message-composer";
import { workspaceKeys, type ChannelDto } from "../lib/workspace-api";
import { queryClient as appQueryClient } from "../lib/query-client";
import { useAuthStore } from "../stores/auth";

describe("Phase 10.3 Channel Categories, Announcement & Slow Mode UI Tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      status: "authed",
      user: {
        id: "u-1",
        email: "alice@example.com",
        displayName: "Alice",
        avatarUrl: null,
      },
      accessToken: "token-1",
    });
  });

  it("renders collapsible category accordions, aggregated mention badge when collapsed, and announcement/default icons", () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ChannelSidebar
            workspace={{
              id: "ws-1",
              slug: "acme",
              name: "Acme",
              role: "admin",
              createdAt: new Date().toISOString(),
            }}
            categories={[
              {
                id: "cat-1",
                workspaceId: "ws-1",
                name: "Projects",
                position: 0,
                isCollapsedDefault: false,
                createdAt: new Date().toISOString(),
              },
              {
                id: "cat-2",
                workspaceId: "ws-1",
                name: "Tech",
                position: 1,
                isCollapsedDefault: false,
                createdAt: new Date().toISOString(),
              },
            ]}
            channels={[
              {
                id: "ch-1",
                workspaceId: "ws-1",
                type: "public",
                name: "announcements",
                topic: null,
                categoryId: "cat-1",
                isAnnouncement: true,
                isDefault: true,
                mentionCount: 4,
                hasUnread: true,
                isMember: true,
                createdBy: "u-1",
                archivedAt: null,
                createdAt: new Date().toISOString(),
              },
            ]}
            activeChannelId="ch-1"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Groups with default channels are shown as one "Channels" group, then direct messages, then teams
    expect(screen.queryByText("Projects")).not.toBeInTheDocument();
    const channelsGroup = screen.getByRole("button", { name: "Channels" });
    const directMessages = screen.getByRole("button", { name: /^direct message/i });
    const follows = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(channelsGroup.compareDocumentPosition(directMessages)).toBe(follows);
    expect(directMessages.compareDocumentPosition(screen.getByText("Tech"))).toBe(follows);
    expect(screen.getByRole("button", { name: "Unreads, 1 new" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mentions & reactions, 4 new" })).toBeInTheDocument();
    expect(screen.getByText("announcements")).toBeInTheDocument();
    expect(screen.getByLabelText("Announcement channel")).toBeInTheDocument();
    expect(screen.queryByText("DEF")).not.toBeInTheDocument();

    // One tile at a time
    const tile = (name: string) => screen.getByRole("button", { name });
    fireEvent.click(tile("Mentions & reactions, 4 new"));
    fireEvent.click(tile("Saved items"));
    expect(tile("Saved items")).toHaveAttribute("aria-pressed", "true");
    expect(tile("Mentions & reactions, 4 new")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(tile("Meetings"));
    expect(tile("Meetings")).toHaveAttribute("aria-pressed", "true");
    expect(tile("Saved items")).toHaveAttribute("aria-pressed", "false");

    // Collapse category -> channel hides & aggregated badge shows on header
    fireEvent.click(channelsGroup);
    expect(screen.queryByText("announcements")).not.toBeInTheDocument();
    expect(screen.getByTestId("category-mention-badge-channels")).toHaveTextContent("4");
  });

  function renderSidebar(role: "admin" | "member") {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const member = (id: string, displayName: string) => ({ id, displayName, role: "member" });
    queryClient.setQueryData(workspaceKeys.members("ws-1"), [
      member("u-3", "Zara"),
      member("u-2", "Bina"),
      member("u-1", "Alice"),
      member("u-4", "Meera"),
    ]);
    const channel = (id: string, extra: object) =>
      ({
        id,
        workspaceId: "ws-1",
        type: "public",
        name: id,
        topic: null,
        isMember: true,
        createdBy: "u-1",
        archivedAt: null,
        createdAt: "2026-12-01T00:00:00Z",
        ...extra,
      }) as ChannelDto;
    const dm = (id: string, userId: string, lastMessageAt: string) =>
      channel(id, { type: "dm", name: null, otherUser: { id: userId }, lastMessageAt });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ChannelSidebar
            workspace={{ id: "ws-1", slug: "acme", name: "Acme", role, createdAt: "" }}
            categories={[]}
            channels={[
              channel("brand-new", { position: 0 }),
              channel("general", { position: 2, hasUnread: true, unreadCount: 7 }),
              channel("welcome", { position: 0, isDefault: true }),
              channel("wins", { archivedAt: "2026-12-02T00:00:00Z", hasUnread: true }),
              dm("dm-3", "u-3", "2026-12-20T00:00:00Z"),
              dm("dm-4", "u-4", "2026-12-28T00:00:00Z"),
            ]}
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  const linkNames = () =>
    screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")?.split("/c/")[1])
      .filter((id) => id && !id.startsWith("dm-"));

  it("hides archived channels, counts messages, and lets an admin move a channel", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(JSON.stringify({ ok: true })));
    renderSidebar("admin");
    expect(linkNames()).toEqual(["welcome", "general", "brand-new"]);
    expect(screen.getByRole("button", { name: "Unreads, 7 new" })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("button", { name: "Move general" }), { key: "ArrowUp" });
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/channels/order"));
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        channelIds: ["general", "welcome", "brand-new"],
      });
    });
  });

  it("shows a dot on Meet when there is a meeting in the next 24 hours", () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    appQueryClient.setQueryData(["meetings", "google-calendar", "global"], {
      connected: true,
      events: [
        { id: "e-1", summary: "Standup", status: "confirmed", startTime: at(1), endTime: at(5) },
      ],
    });
    renderSidebar("member");
    expect(screen.getByRole("button", { name: "Meetings, 1 upcoming" })).toBeInTheDocument();
    appQueryClient.clear();
  });

  it("does not let members move channels", () => {
    renderSidebar("member");
    expect(linkNames()).toEqual(["welcome", "general", "brand-new"]);
    expect(screen.queryByRole("button", { name: /^move /i })).not.toBeInTheDocument();
  });

  it("lists the latest chats first, then other members from A to Z", () => {
    renderSidebar("member");
    fireEvent.click(screen.getByRole("button", { name: /^direct message/i }));
    const text = document.body.textContent ?? "";
    const positions = ["Meera", "Zara", "Alice", "Bina"].map((name) => text.indexOf(name));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(positions[0]).toBeGreaterThan(-1);
  });

  it("renders announcement read-only banner for non-admins and slow mode countdown when member sends a message", () => {
    const onSend = vi.fn();

    const { rerender } = render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="announcements"
        isArchived={false}
        isAnnouncement={true}
        canPostInAnnouncement={false}
        isMember={true}
        isJoining={false}
        members={[]}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={onSend}
      />,
    );

    expect(screen.getByTestId("announcement-channel-banner")).toHaveTextContent(
      "Only administrators and moderators can post in this announcement channel",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    // Slow mode countdown after sending
    rerender(
      <MessageComposer
        workspaceId="ws-1"
        channelName="slow-chat"
        isArchived={false}
        isAnnouncement={false}
        canPostInAnnouncement={true}
        slowModeSeconds={15}
        isSlowModeExempt={false}
        isMember={true}
        isJoining={false}
        members={[]}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={onSend}
      />,
    );

    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Hello slow mode" } });
    fireEvent.click(screen.getByRole("button", { name: /send message/i }));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("slow-mode-banner")).toHaveTextContent(
      "Slow mode is active. You can send another message in 15s",
    );
    expect(screen.getByRole("button", { name: /send message/i })).toBeDisabled();
  });
});
