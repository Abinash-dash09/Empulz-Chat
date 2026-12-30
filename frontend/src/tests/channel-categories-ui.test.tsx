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
import { useUiStore } from "../stores/ui";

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

  it("switches to another workspace from the workspace menu", () => {
    const onSwitch = vi.fn();
    const base = { slug: "s", role: "member" as const, createdAt: "" };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <ChannelSidebar
            workspace={{ ...base, id: "ws-1", name: "Acme" }}
            otherWorkspaces={[{ ...base, id: "ws-2", name: "Test only" }]}
            onSwitchWorkspace={onSwitch}
            categories={[]}
            channels={[]}
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Workspace menu for Acme" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Switch to Test only" }));
    expect(onSwitch).toHaveBeenCalledWith("ws-2");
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

  it("removes Browse channels, hides empty Channels section for members (keeps for admins), and hides other team headings", () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const commonCats = [
      {
        id: "cat-ev",
        workspaceId: "ws-1",
        name: "Everyone",
        position: 0,
        isCollapsedDefault: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: "cat-sales",
        workspaceId: "ws-1",
        name: "Sales",
        position: 1,
        isCollapsedDefault: false,
        createdAt: new Date().toISOString(),
      },
    ];
    const commonChans = [
      {
        id: "ch-gen",
        workspaceId: "ws-1",
        type: "public" as const,
        name: "general",
        topic: null,
        categoryId: "cat-ev",
        isDefault: true,
        createdBy: "u-1",
        isMember: true,
        archivedAt: null,
        createdAt: new Date().toISOString(),
      },
      {
        id: "ch-sales",
        workspaceId: "ws-1",
        type: "private" as const,
        name: "sales-team",
        topic: null,
        categoryId: "cat-sales",
        createdBy: "u-1",
        isMember: true,
        archivedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];

    // 1. Sales member with only a Sales channel: no Browse channels, empty Channels group is hidden, Direct messages stays visible, no Tech heading
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ChannelSidebar
            workspace={{
              id: "ws-1",
              slug: "acme",
              name: "Acme",
              role: "member",
              createdAt: new Date().toISOString(),
            }}
            categories={[commonCats[1]!]}
            channels={[commonChans[1]!]}
            activeChannelId="ch-sales"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("button", { name: /browse channels/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^channels$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^direct message/i })).toBeInTheDocument();
    expect(screen.getByText("Sales")).toBeInTheDocument();
    expect(screen.queryByText("Tech")).not.toBeInTheDocument();

    // 2. Tech member with general (in Channels) and techies (in Tech): sees Channels and Tech, no Sales heading
    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ChannelSidebar
            workspace={{
              id: "ws-1",
              slug: "acme",
              name: "Acme",
              role: "member",
              createdAt: new Date().toISOString(),
            }}
            categories={[
              commonCats[0]!,
              {
                id: "cat-tech",
                workspaceId: "ws-1",
                name: "Tech",
                position: 1,
                isCollapsedDefault: false,
                createdAt: new Date().toISOString(),
              },
            ]}
            channels={[
              commonChans[0]!,
              {
                id: "ch-tech",
                workspaceId: "ws-1",
                type: "private",
                name: "techies",
                topic: null,
                categoryId: "cat-tech",
                createdBy: "u-1",
                isMember: true,
                archivedAt: null,
                createdAt: new Date().toISOString(),
              },
            ]}
            activeChannelId="ch-gen"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: /^channels$/i })).toBeInTheDocument();
    expect(screen.getByText("Tech")).toBeInTheDocument();
    expect(screen.queryByText("Sales")).not.toBeInTheDocument();

    // 3. Admin: always sees Channels section (even when empty) because they need the + button
    rerender(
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
            categories={[commonCats[1]!]}
            channels={[commonChans[1]!]}
            activeChannelId="ch-sales"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: /^channels$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create channel" })).toBeInTheDocument();
  });

  it("allows admins to delete non-protected sections with confirm/cancel/error and hides delete from members and protected sections", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    useUiStore.setState({ toast: null });

    let deleteShouldFail = false;
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/workspaces/ws-1/categories/cat-custom" && init?.method === "DELETE") {
        if (deleteShouldFail) {
          return {
            ok: false,
            status: 500,
            headers: new Headers({ "content-type": "application/json" }),
            json: async () => ({ error: { message: "Delete failed" } }),
          };
        }
        return {
          ok: true,
          status: 204,
          headers: new Headers(),
          json: async () => ({}),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({ members: [], categories: [], roles: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const categories = [
      {
        id: "cat-start",
        workspaceId: "ws-1",
        name: "Start here",
        position: 0,
        isCollapsedDefault: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: "cat-def",
        workspaceId: "ws-1",
        name: "Default Group",
        position: 1,
        isCollapsedDefault: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: "cat-tech",
        workspaceId: "ws-1",
        name: "Tech",
        position: 2,
        isCollapsedDefault: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: "cat-custom",
        workspaceId: "ws-1",
        name: "Projects",
        position: 3,
        isCollapsedDefault: false,
        createdAt: new Date().toISOString(),
      },
    ];
    const channels = [
      {
        id: "ch-1",
        workspaceId: "ws-1",
        type: "public" as const,
        name: "general",
        topic: null,
        categoryId: "cat-def",
        isDefault: true,
        createdBy: "u-1",
        isMember: true,
        archivedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];

    // Member sees no delete buttons
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ChannelSidebar
            workspace={{
              id: "ws-1",
              slug: "acme",
              name: "Acme",
              role: "member",
              createdAt: new Date().toISOString(),
            }}
            categories={categories}
            channels={channels}
            activeChannelId="ch-1"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: /delete section/i })).not.toBeInTheDocument();

    // Admin sees delete only for Projects (not Start here, Default Group with isDefault, or Tech)
    rerender(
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
            categories={categories}
            channels={channels}
            activeChannelId="ch-1"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      screen.queryByRole("button", { name: "Delete section Start here" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete section Default Group" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete section Tech" })).not.toBeInTheDocument();
    const deleteBtn = screen.getByRole("button", { name: "Delete section Projects" });

    // Cancel flow
    fireEvent.click(deleteBtn);
    expect(
      screen.getByText(
        "Delete section Projects? Channels inside it are not deleted. They move to Channels.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByText(
        "Delete section Projects? Channels inside it are not deleted. They move to Channels.",
      ),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([, i]) => (i as RequestInit | undefined)?.method === "DELETE"),
    ).toHaveLength(0);

    // Error flow
    deleteShouldFail = true;
    fireEvent.click(deleteBtn);
    fireEvent.click(screen.getByRole("button", { name: "Delete section" }));
    await waitFor(() => expect(useUiStore.getState().toast?.message).toBe("Delete failed"));

    // Confirm success flow
    deleteShouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Delete section" }));
    await waitFor(() =>
      expect(
        screen.queryByText(
          "Delete section Projects? Channels inside it are not deleted. They move to Channels.",
        ),
      ).not.toBeInTheDocument(),
    );
    expect(invalidateSpy).toHaveBeenCalled();
  });

  it("hides empty sections for members, keeps them for admins, removes deleted section heading without refresh, and refetches categories when channels key is invalidated", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let categoriesFetchCount = 0;
    let serverCategories = [
      {
        id: "cat-def",
        workspaceId: "ws-1",
        name: "Start here",
        position: 0,
        isCollapsedDefault: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: "cat-empty",
        workspaceId: "ws-1",
        name: "Projects",
        position: 1,
        isCollapsedDefault: false,
        createdAt: new Date().toISOString(),
      },
    ];
    const channels = [
      {
        id: "ch-1",
        workspaceId: "ws-1",
        type: "public" as const,
        name: "general",
        topic: null,
        categoryId: "cat-def",
        isDefault: true,
        createdBy: "u-1",
        isMember: true,
        archivedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/v1/workspaces/ws-1/channels" && (!init?.method || init.method === "GET")) {
        categoriesFetchCount += 1;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({ categories: serverCategories }),
        };
      }
      if (url === "/api/v1/workspaces/ws-1/categories/cat-empty" && init?.method === "DELETE") {
        serverCategories = serverCategories.filter((c) => c.id !== "cat-empty");
        return {
          ok: true,
          status: 204,
          headers: new Headers(),
          json: async () => ({}),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({ members: [], categories: [], roles: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    // 1. Member does not see empty section heading
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ChannelSidebar
            workspace={{
              id: "ws-1",
              slug: "acme",
              name: "Acme",
              role: "member",
              createdAt: new Date().toISOString(),
            }}
            channels={channels}
            activeChannelId="ch-1"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText("general")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /^channels$/i })).toBeInTheDocument();
    expect(screen.queryByText("Projects")).not.toBeInTheDocument();

    // Invalidating workspaceKeys.channels also refetches categories
    const countBeforeInvalidate = categoriesFetchCount;
    await queryClient.invalidateQueries({ queryKey: workspaceKeys.channels("ws-1") });
    await waitFor(() => expect(categoriesFetchCount).toBeGreaterThan(countBeforeInvalidate));

    // 2. Admin sees empty section heading and deleting it removes heading without refresh
    rerender(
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
            channels={channels}
            activeChannelId="ch-1"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText("Projects")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Delete section Projects" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete section" }));

    await waitFor(() => expect(screen.queryByText("Projects")).not.toBeInTheDocument());
  });

  it("shows Archived channels button only to admins with archived channels and opens the archived list", () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const activeOnly = [
      {
        id: "ch-gen",
        workspaceId: "ws-1",
        type: "public" as const,
        name: "general",
        topic: null,
        isDefault: true,
        createdBy: "u-1",
        isMember: true,
        archivedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];
    const withArchived = [
      ...activeOnly,
      {
        id: "ch-old",
        workspaceId: "ws-1",
        type: "public" as const,
        name: "old-stuff",
        topic: null,
        createdBy: "u-1",
        isMember: true,
        archivedAt: "2026-12-02T00:00:00Z",
        createdAt: new Date().toISOString(),
      },
    ];

    // 1. Member with archived channels: button is hidden
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ChannelSidebar
            workspace={{
              id: "ws-1",
              slug: "acme",
              name: "Acme",
              role: "member",
              createdAt: new Date().toISOString(),
            }}
            categories={[]}
            channels={withArchived}
            activeChannelId="ch-gen"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: "Archived channels" })).not.toBeInTheDocument();

    // 2. Admin without archived channels: button is hidden
    rerender(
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
            categories={[]}
            channels={activeOnly}
            activeChannelId="ch-gen"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: "Archived channels" })).not.toBeInTheDocument();

    // 3. Admin with archived channels: button is shown and opens dialog listing only archived channels
    rerender(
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
            categories={[]}
            channels={withArchived}
            activeChannelId="ch-gen"
            isLoading={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const archivedBtn = screen.getByRole("button", { name: "Archived channels" });
    fireEvent.click(archivedBtn);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("#old-stuff (archived)")).toBeInTheDocument();
    expect(screen.queryByText("#general (archived)")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open" })).toBeInTheDocument();
  });
});
