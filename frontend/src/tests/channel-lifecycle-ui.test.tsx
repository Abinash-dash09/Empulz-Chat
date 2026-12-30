import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { ChannelArea } from "../components/workspace/channel-area";
import { WorkspaceSettingsView } from "../views/workspace-settings-view";
import { WorkspaceShell } from "../views/workspace-shell";
import { queryClient } from "../lib/query-client";
import { workspaceKeys, type ChannelDto } from "../lib/workspace-api";
import { messageKeys } from "../lib/message-cache";
import { useAuthStore } from "../stores/auth";
import { handleRealtimeFrame, setRealtimeNavigator } from "../stores/realtime";
import { useUiStore } from "../stores/ui";

const USER_ADMIN = {
  id: "u-admin",
  email: "admin@example.com",
  displayName: "Admin User",
  avatarUrl: null,
};
const USER_MEMBER = {
  id: "u-member",
  email: "member@example.com",
  displayName: "Member User",
  avatarUrl: null,
};
const WS_ID = "ws-lifecycle-test";

function makeChannel(overrides: Partial<ChannelDto> = {}): ChannelDto {
  return {
    id: "ch-1",
    workspaceId: WS_ID,
    type: "public",
    name: "announcements",
    topic: "Team updates",
    description: null,
    createdBy: USER_ADMIN.id,
    archivedAt: null,
    archivedBy: null,
    createdAt: new Date().toISOString(),
    isMember: true,
    hasUnread: false,
    mentionCount: 0,
    lastMessageId: null,
    lastMessageAt: null,
    lastReadMessageId: null,
    ...overrides,
  } as unknown as ChannelDto;
}

function makeJsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => data,
  } as Response;
}

function renderChannelArea(
  channel: ChannelDto,
  userId = USER_ADMIN.id,
  myRole: "superadmin" | "admin" | "member" = "admin",
) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <ChannelArea workspaceId={WS_ID} myRole={myRole} currentUserId={userId} channel={channel} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("Channel Lifecycle UI Tests (Phase 2.2)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient.clear();
    useAuthStore.setState({ status: "authed", user: USER_ADMIN, accessToken: "token" });
    useUiStore.setState({
      sidebarOpen: true,
      drawerOpen: false,
      toast: null,
      pendingInviteToken: null,
    });

    // Default fetch: messages endpoint returns empty list
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (String(url).includes("/messages")) {
          return makeJsonResponse({ messages: [], hasMore: false });
        }
        if (String(url).includes("/members") && !String(url).includes("/channels")) {
          return makeJsonResponse({ members: [] });
        }
        return makeJsonResponse({});
      }),
    );

    // Seed channel data in react-query
    queryClient.setQueryData(workspaceKeys.members(WS_ID), []);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders channel topic text", async () => {
    const channel = makeChannel({ topic: "Important announcements" });
    renderChannelArea(channel);
    expect(await screen.findByTestId("channel-topic-text")).toHaveTextContent(
      "Important announcements",
    );
  });

  it("shows 'Add a topic' placeholder when topic is empty and user is a member", async () => {
    const channel = makeChannel({ topic: null, isMember: true });
    renderChannelArea(channel);
    expect(await screen.findByTestId("channel-topic-text")).toHaveTextContent("Add a topic");
  });

  it("shows 'No topic set' when topic is empty and user is NOT a member", async () => {
    const channel = makeChannel({ topic: null, isMember: false });
    renderChannelArea(channel, USER_MEMBER.id, "member");
    // non-member: canEditTopic = false
    expect(await screen.findByTestId("channel-topic-text")).toHaveTextContent("No topic set");
  });

  it("shows Edit Topic option in settings menu for channel member", async () => {
    const channel = makeChannel({ isMember: true, topic: "Current topic" });
    renderChannelArea(channel, USER_MEMBER.id, "member");
    // channel.isMember = true → canEditTopic = true → Edit Topic is in settings menu
    fireEvent.click(await screen.findByTestId("channel-settings-menu-button"));
    expect(await screen.findByRole("menuitem", { name: "Edit Topic" })).toBeInTheDocument();
  });

  it("offers the header buttons in the settings menu too, for phones", async () => {
    renderChannelArea(makeChannel({ isMember: true }), USER_MEMBER.id, "member");
    fireEvent.click(await screen.findByTestId("channel-settings-menu-button"));
    for (const name of [/^pin/i, "Canvas", "Catch me up", "Search"]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("menuitem", { name: "Notifications" }));
    expect(
      screen.getByRole("menu", { name: "Channel notification preferences" }),
    ).toBeInTheDocument();
  });

  it("hides Edit Topic option in settings menu for non-member non-manager", async () => {
    const channel = makeChannel({ isMember: false });
    renderChannelArea(channel, USER_MEMBER.id, "member");
    fireEvent.click(await screen.findByTestId("channel-settings-menu-button"));
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: "Edit Topic" })).not.toBeInTheDocument();
    });
  });

  it("shows Archived badge when channel is archived", async () => {
    const channel = makeChannel({ archivedAt: new Date().toISOString() });
    renderChannelArea(channel);
    expect(await screen.findByText("Archived")).toBeInTheDocument();
  });

  it("admin sees Archive/Unarchive button in header for non-general channel", async () => {
    const channel = makeChannel({ archivedAt: null });
    renderChannelArea(channel, USER_ADMIN.id, "admin");
    fireEvent.click(await screen.findByTestId("channel-settings-menu-button"));
    // canArchive = true for admin on non-DM, non-general channel
    expect(await screen.findByRole("menuitem", { name: /archive channel/i })).toBeInTheDocument();
  });

  it("admin sees Unarchive button when channel is archived", async () => {
    const channel = makeChannel({ archivedAt: new Date().toISOString() });
    renderChannelArea(channel, USER_ADMIN.id, "admin");
    fireEvent.click(await screen.findByTestId("channel-settings-menu-button"));
    expect(
      await screen.findByRole("menuitem", { name: /^unarchive channel$/i }),
    ).toBeInTheDocument();
  });

  it("non-admin member does NOT see Archive button", async () => {
    const channel = makeChannel({ archivedAt: null, createdBy: USER_ADMIN.id });
    renderChannelArea(channel, USER_MEMBER.id, "member");
    fireEvent.click(await screen.findByTestId("channel-settings-menu-button"));
    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: /archive channel/i })).not.toBeInTheDocument();
    });
  });

  it("clicking archive button opens confirm dialog", async () => {
    const channel = makeChannel({ archivedAt: null });
    renderChannelArea(channel, USER_ADMIN.id, "admin");

    fireEvent.click(await screen.findByTestId("channel-settings-menu-button"));
    const archiveBtn = await screen.findByRole("menuitem", { name: /^archive channel$/i });
    fireEvent.click(archiveBtn);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/archive #announcements/i)).toBeInTheDocument();
  });

  it("message composer shows archived banner when channel is archived", async () => {
    const channel = makeChannel({ archivedAt: new Date().toISOString(), isMember: true });
    renderChannelArea(channel, USER_ADMIN.id, "admin");
    // MessageComposer shows the archived banner text
    expect(await screen.findByText(/this channel is archived/i)).toBeInTheDocument();
  });

  it("message composer shows Unarchive button in banner for admin and hides for non-admin", async () => {
    const channel = makeChannel({ archivedAt: new Date().toISOString(), isMember: true });
    const { unmount } = renderChannelArea(channel, USER_ADMIN.id, "admin");
    expect(await screen.findByRole("button", { name: /^unarchive channel$/i })).toBeInTheDocument();
    unmount();

    renderChannelArea(channel, USER_MEMBER.id, "member");
    expect(await screen.findByText(/this channel is archived/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /unarchive/i })).not.toBeInTheDocument();
  });

  it("settings menu button is visible for non-DM channels", async () => {
    const channel = makeChannel();
    renderChannelArea(channel);
    expect(await screen.findByTestId("channel-settings-menu-button")).toBeInTheDocument();
  });

  it("settings menu opens on click and shows options", async () => {
    const channel = makeChannel({ isMember: true });
    renderChannelArea(channel, USER_ADMIN.id, "admin");

    const settingsBtn = await screen.findByTestId("channel-settings-menu-button");
    fireEvent.click(settingsBtn);

    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /edit topic/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /archive channel/i })).toBeInTheDocument();
  });

  it("channel.updated and channel.archived WS frames update React Query cache", async () => {
    const channel = makeChannel({ topic: "Old topic" });
    queryClient.setQueryData(workspaceKeys.channels(WS_ID), [channel]);
    queryClient.setQueryData(workspaceKeys.channelDetail(WS_ID, channel.id), { channel });
    queryClient.setQueryData(messageKeys.channel(WS_ID, channel.id), {
      messages: [],
      hasMore: false,
    });

    renderChannelArea(channel);
    expect(await screen.findByTestId("channel-topic-text")).toHaveTextContent("Old topic");

    handleRealtimeFrame({
      v: 1,
      type: "channel.updated",
      workspaceId: WS_ID,
      channelId: channel.id,
      data: { channel: { topic: "New WS topic" } },
    });

    const cachedAfterUpdate = queryClient.getQueryData<ChannelDto[]>(workspaceKeys.channels(WS_ID));
    expect(cachedAfterUpdate?.[0]).toMatchObject({ topic: "New WS topic" });

    const archivedAt = new Date().toISOString();
    handleRealtimeFrame({
      v: 1,
      type: "channel.archived",
      workspaceId: WS_ID,
      channelId: channel.id,
      data: { archivedAt, archivedBy: USER_ADMIN.id },
    });

    const cachedAfterArchive = queryClient.getQueryData<ChannelDto[]>(
      workspaceKeys.channels(WS_ID),
    );
    expect(cachedAfterArchive?.[0]).toMatchObject({ archivedAt, archivedBy: USER_ADMIN.id });
  });

  it("shows Delete channel in red below Archive only for admin+, requires exact name, handles live channel.deleted, and works at 375px mobile", async () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 375 });
    window.dispatchEvent(new Event("resize"));

    const channel = makeChannel({ id: "ch-del-1", name: "temp-alerts" });
    const general = makeChannel({ id: "ch-gen-1", name: "general" });
    queryClient.setQueryData(workspaceKeys.channels(WS_ID), [general, channel]);

    const deleteCalls: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (init?.method === "DELETE" && u.includes(`/channels/${channel.id}`)) {
          deleteCalls.push({ url: u, body: JSON.parse(String(init.body ?? "{}")) });
          return makeJsonResponse({}, 204);
        }
        return makeJsonResponse({ messages: [], hasMore: false, pinnedMessages: [] });
      }),
    );

    const { unmount } = renderChannelArea(channel, USER_ADMIN.id, "admin");
    fireEvent.click(screen.getByRole("button", { name: "Channel settings" }));

    const deleteItem = await screen.findByRole("menuitem", { name: /^delete channel$/i });
    expect(deleteItem.className).toContain("text-danger");
    fireEvent.click(deleteItem);

    expect(
      await screen.findByText(/All messages and files in this channel will be deleted forever/i),
    ).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: /^delete channel$/i });
    expect(confirmBtn).toBeDisabled();

    const input = screen.getByPlaceholderText("temp-alerts");
    fireEvent.change(input, { target: { value: "wrong" } });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: "temp-alerts" } });
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(deleteCalls).toHaveLength(1);
    });
    expect(deleteCalls[0]!.body).toEqual({ name: "temp-alerts" });
    unmount();

    // Regular member does not see Delete channel
    useAuthStore.setState({ status: "authed", user: USER_MEMBER, accessToken: "token" });
    const { unmount: unmountMember } = renderChannelArea(channel, USER_MEMBER.id, "member");
    fireEvent.click(screen.getByRole("button", { name: "Channel settings" }));
    expect(screen.queryByRole("menuitem", { name: /^delete channel$/i })).not.toBeInTheDocument();
    unmountMember();

    // Live channel.deleted removes channel and navigates viewer to #general with notice
    const navCalls: string[] = [];
    setRealtimeNavigator((to) => {
      navCalls.push(to);
    });
    queryClient.setQueryData(workspaceKeys.channels(WS_ID), [general, channel]);
    window.history.pushState({}, "", `/w/${WS_ID}/c/${channel.id}`);

    handleRealtimeFrame({
      v: 1,
      type: "channel.deleted",
      workspaceId: WS_ID,
      channelId: channel.id,
      data: { channelId: channel.id, name: "temp-alerts" },
    });

    const remaining = queryClient.getQueryData<ChannelDto[]>(workspaceKeys.channels(WS_ID));
    expect(remaining?.map((c) => c.id)).toEqual([general.id]);
    expect(navCalls).toContain(`/w/${WS_ID}/c/${general.id}`);
    expect(useUiStore.getState().toast?.message).toContain("#temp-alerts");
    setRealtimeNavigator(null);
  });

  it("renders WorkspaceSettingsView without 'design' option and displays legacy 'design' member as None", async () => {
    useAuthStore.setState({ status: "authed", user: USER_ADMIN, accessToken: "token" });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        const u = String(url);
        if (u.endsWith("/workspaces")) {
          return makeJsonResponse({
            workspaces: [
              {
                id: WS_ID,
                slug: "acme",
                name: "Acme",
                role: "admin",
                createdAt: "2026-11-01T00:00:00.000Z",
              },
            ],
          });
        }
        if (u.includes("/members")) {
          return makeJsonResponse({
            members: [
              {
                id: USER_ADMIN.id,
                displayName: USER_ADMIN.displayName,
                avatarUrl: null,
                role: "admin",
                team: null,
                joinedAt: "2026-11-01T00:00:00.000Z",
              },
              {
                id: "u-legacy-design",
                displayName: "Legacy Designer",
                avatarUrl: null,
                role: "member",
                team: "design",
                joinedAt: "2026-11-01T00:00:00.000Z",
              },
            ],
          });
        }
        return makeJsonResponse({ invites: [], logs: [], entries: [], categories: [], roles: [] });
      }),
    );

    render(
      <MemoryRouter initialEntries={[`/w/${WS_ID}/settings`]}>
        <QueryClientProvider client={queryClient}>
          <Routes>
            <Route path="/w/:workspaceId/settings" element={<WorkspaceSettingsView />} />
          </Routes>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    const select = (await screen.findByLabelText("Team for Legacy Designer")) as HTMLSelectElement;
    expect(select.value).toBe("");
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).not.toContain("design");
    expect(optionValues).toEqual(["", "tech", "sales", "general"]);
  });

  it("shows only '#name was deleted' when open channel is deleted, while keeping 'Channel not found or you are not a member' for a truly missing channel", async () => {
    useAuthStore.setState({ status: "authed", user: USER_MEMBER, accessToken: "token" });
    const general = makeChannel({ id: "ch-gen-2", name: "general" });
    const deletedCh = makeChannel({ id: "ch-del-2", name: "temp-alerts" });
    const missingChId = "ch-missing-404";

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        const u = String(url);
        if (u.endsWith("/workspaces")) {
          return makeJsonResponse({
            workspaces: [
              {
                id: WS_ID,
                slug: "acme",
                name: "Acme",
                role: "member",
                createdAt: "2026-11-01T00:00:00.000Z",
              },
            ],
          });
        }
        if (u.endsWith(`/workspaces/${WS_ID}/channels`)) {
          return makeJsonResponse({ channels: [general, deletedCh] });
        }
        if (u.endsWith(`/workspaces/${WS_ID}/channels/${deletedCh.id}`)) {
          return makeJsonResponse({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
        }
        if (u.endsWith(`/workspaces/${WS_ID}/channels/${missingChId}`)) {
          return makeJsonResponse({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
        }
        return makeJsonResponse({
          members: [],
          online: [],
          items: [],
          messages: [],
          hasMore: false,
        });
      }),
    );

    // 1. Deleted open channel -> shows "#temp-alerts was deleted", NOT "Channel not found or you are not a member"
    const { unmount } = render(
      <MemoryRouter initialEntries={[`/w/${WS_ID}/c/${deletedCh.id}`]}>
        <QueryClientProvider client={queryClient}>
          <Routes>
            <Route path="/w/:workspaceId/c/:channelId" element={<WorkspaceShell />} />
            <Route path="/w/:workspaceId" element={<div>Workspace Home</div>} />
          </Routes>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    await screen.findByText("general");
    handleRealtimeFrame({
      v: 1,
      type: "channel.deleted",
      workspaceId: WS_ID,
      channelId: deletedCh.id,
      data: { channelId: deletedCh.id, name: "temp-alerts" },
    });

    await waitFor(() => {
      expect(useUiStore.getState().toast?.message).toBe("#temp-alerts was deleted");
    });
    expect(useUiStore.getState().toast?.message).not.toBe(
      "Channel not found or you are not a member",
    );
    unmount();

    // 2. Truly missing channel -> still shows "Channel not found or you are not a member"
    queryClient.clear();
    useUiStore.setState({ toast: null });
    render(
      <MemoryRouter initialEntries={[`/w/${WS_ID}/c/${missingChId}`]}>
        <QueryClientProvider client={queryClient}>
          <Routes>
            <Route path="/w/:workspaceId/c/:channelId" element={<WorkspaceShell />} />
            <Route path="/w/:workspaceId" element={<div>Workspace Home</div>} />
          </Routes>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useUiStore.getState().toast?.message).toBe(
        "Channel not found or you are not a member",
      );
    });
  });
});
