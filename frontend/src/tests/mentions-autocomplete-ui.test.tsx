import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { WorkspaceShell } from "../views/workspace-shell";
import { queryClient } from "../lib/query-client";
import { messageKeys, type ChannelMessageCache, type MessageDto } from "../lib/message-cache";
import { workspaceKeys, type ChannelDto, type WorkspaceDto } from "../lib/workspace-api";
import { useAuthStore } from "../stores/auth";
import { handleRealtimeFrame } from "../stores/realtime";
import { useUiStore } from "../stores/ui";
import { FormattedBody } from "../components/messages/formatted-body";
import { ChannelNotificationPopover } from "../components/workspace/channel-notification-popover";
import { MessageComposer } from "../components/messages/message-composer";
import { getMessagePreview } from "../lib/message-popup";
import { ForwardMessageModal } from "../components/messages/forward-message-modal";
import { SavedItemsDrawer } from "../components/workspace/drawers/saved-items-drawer";
import { MessageSearchModal } from "../components/workspace/message-search-modal";

const USER_ALICE = {
  id: "u-alice",
  email: "alice@example.com",
  displayName: "Alice Tester",
  avatarUrl: null,
};

const USER_BOB = {
  id: "u-bob",
  email: "bob@example.com",
  displayName: "Bob Builder",
  avatarUrl: null,
};

const WS_ID = "01936b8e-7c00-7000-8000-000000000010";
const CH_ID = "01936b8e-7c00-7000-8000-000000000020";
const CH_SEC_ID = "01936b8e-7c00-7000-8000-000000000021";
const CH_DM_ID = "01936b8e-7c00-7000-8000-000000000022";
const CH_ARCHIVED_ID = "01936b8e-7c00-7000-8000-000000000023";

function makeJsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => data,
  } as Response;
}

const WORKSPACE_FIXTURE: WorkspaceDto = {
  id: WS_ID,
  slug: "acme",
  name: "Acme Labs",
  role: "admin",
  createdAt: "2026-11-01T00:00:00.000Z",
};

const CHANNEL_FIXTURE: ChannelDto = {
  id: CH_ID,
  workspaceId: WS_ID,
  type: "public",
  name: "general",
  topic: "General discussion",
  createdBy: USER_ALICE.id,
  archivedAt: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  isMember: true,
  hasUnread: false,
  mentionCount: 0,
  lastMessageId: null,
  lastMessageAt: null,
  lastReadMessageId: null,
};

const INITIAL_MESSAGES: MessageDto[] = [
  {
    id: "01936b8e-7c00-7000-8000-000000000101",
    channelId: CH_ID,
    authorId: USER_BOB.id,
    author: { displayName: USER_BOB.displayName },
    kind: "user",
    body: `Heads up @here and @channel @everyone — cc @Alice Tester and @Bob Builder in <#${CH_SEC_ID}>`,
    createdAt: "2026-11-29T07:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    reactions: [],
    mentions: [USER_ALICE.id, USER_BOB.id],
    specialMentions: ["here"],
    channelLinks: [{ id: CH_SEC_ID, name: "engineering", accessible: true }],
    attachments: [],
    unfurls: [],
  },
];

function renderShell() {
  return render(
    <MemoryRouter initialEntries={[`/w/${WS_ID}/c/${CH_ID}`]}>
      <QueryClientProvider client={queryClient}>
        <Routes>
          <Route path="/w/:workspaceId/c/:channelId" element={<WorkspaceShell />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("Phase 3.3 Mentions Autocomplete & Navigation Web UI Tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient.clear();
    useAuthStore.setState({ status: "authed", user: USER_ALICE, accessToken: "token" });
    useUiStore.setState({
      sidebarOpen: true,
      drawerOpen: false,
      pinsOpen: false,
      activeThreadParentId: null,
      searchOpen: false,
      toast: null,
      pendingInviteToken: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubDefaultFetch() {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u === "/api/v1/workspaces") {
          return makeJsonResponse({ workspaces: [WORKSPACE_FIXTURE] });
        }
        if (u === `/api/v1/workspaces/${WS_ID}/channels`) {
          return makeJsonResponse({
            channels: [
              CHANNEL_FIXTURE,
              {
                ...CHANNEL_FIXTURE,
                id: CH_SEC_ID,
                name: "engineering",
                topic: "Engineering",
              },
              {
                ...CHANNEL_FIXTURE,
                id: CH_DM_ID,
                type: "dm",
                name: null,
              },
              {
                ...CHANNEL_FIXTURE,
                id: CH_ARCHIVED_ID,
                name: "old-archive",
                archivedAt: "2026-11-10T00:00:00.000Z",
              },
            ],
          });
        }
        if (u === `/api/v1/workspaces/${WS_ID}/members`) {
          return makeJsonResponse({
            members: [
              {
                id: USER_ALICE.id,
                displayName: USER_ALICE.displayName,
                avatarUrl: null,
                role: "admin",
                joinedAt: "2026-11-01",
                customStatusEmoji: "🚀",
                customStatusText: "Deploying releases",
              },
              {
                id: USER_BOB.id,
                displayName: USER_BOB.displayName,
                avatarUrl: null,
                role: "member",
                joinedAt: "2026-11-01",
                customStatusEmoji: "🛠️",
                customStatusText: "Fixing pipelines",
              },
            ],
          });
        }
        if (u === `/api/v1/workspaces/${WS_ID}/presence`) {
          return makeJsonResponse({ online: [USER_BOB.id] });
        }
        if (u === `/api/v1/workspaces/${WS_ID}/channels/${CH_ID}/pins`) {
          return makeJsonResponse({ pinnedMessages: [] });
        }
        if (u.includes(`/channels/${CH_ID}/messages`) && (!init?.method || init.method === "GET")) {
          return makeJsonResponse({
            messages: INITIAL_MESSAGES,
            hasMore: false,
          });
        }
        return makeJsonResponse({});
      }),
    );
  }

  it("opens @ mention autocomplete with @here, members, and openable #channels (excluding @channel, DMs, archived), supports keyboard selection, and renders clickable channel links", async () => {
    stubDefaultFetch();
    renderShell();

    // Wait for composer and existing message with @here pill and #engineering channel link
    const composer = await screen.findByLabelText("Message #general");
    const broadcastPill = await screen.findByTestId("broadcast-mention-pill");
    expect(broadcastPill).toHaveTextContent("@here");
    const channelLinkPill = await screen.findByTestId("channel-link-pill");
    expect(channelLinkPill).toHaveTextContent("#engineering");

    // Current user @Alice Tester highlight vs @Bob Builder mention button
    const aliceMentionBtn = screen.getByRole("button", { name: "@Alice Tester" });
    const bobMentionBtn = screen.getByRole("button", { name: "@Bob Builder" });
    expect(aliceMentionBtn.className).toContain("bg-mention");
    expect(bobMentionBtn.className).not.toContain("bg-mention");

    // Click @Bob Builder mention -> opens profile dialog with role, online dot & custom status
    fireEvent.click(bobMentionBtn);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Bob Builder")).toBeInTheDocument();
    expect(within(dialog).getByText("Online")).toBeInTheDocument();
    expect(within(dialog).getByText("member")).toBeInTheDocument();
    expect(within(dialog).getByText("Fixing pipelines")).toBeInTheDocument();

    // Close dialog via Escape
    fireEvent.keyDown(dialog, { key: "Escape" });

    // Type "@" in composer to open mentions listbox
    fireEvent.change(composer, { target: { value: "@", selectionStart: 1 } });

    const listbox = await screen.findByRole("listbox", { name: "Mention members" });
    const options = within(listbox).getAllByRole("option");
    expect(options.length).toBe(5); // @here, Alice Tester, Bob Builder, #general, #engineering

    expect(within(listbox).queryByText("@channel")).not.toBeInTheDocument();
    expect(within(listbox).getByText("@here")).toBeInTheDocument();
    expect(within(listbox).getByText("Notify active members in this channel")).toBeInTheDocument();
    expect(within(listbox).getByText("#general")).toBeInTheDocument();
    expect(within(listbox).getByText("#engineering")).toBeInTheDocument();
    expect(within(listbox).queryByText("#old-archive")).not.toBeInTheDocument();
    // Online presence indicator rendered inside member options
    expect(within(listbox).getAllByRole("img", { name: "Online" }).length).toBeGreaterThanOrEqual(
      1,
    );

    // ArrowDown moves selection from index 0 (@here) -> index 1 (Alice Tester), then Tab inserts
    fireEvent.keyDown(composer, { key: "ArrowDown" });
    fireEvent.keyDown(composer, { key: "Tab" });

    await waitFor(() => {
      expect((composer as HTMLTextAreaElement).value).toBe("@Alice Tester ");
    });

    // Type "@eng" -> filters to #engineering and Enter inserts `<#CH_SEC_ID> `
    fireEvent.change(composer, { target: { value: "@eng", selectionStart: 4 } });
    const filteredListbox = await screen.findByRole("listbox", { name: "Mention members" });
    expect(within(filteredListbox).getByText("#engineering")).toBeInTheDocument();
    expect(within(filteredListbox).queryByText("@here")).not.toBeInTheDocument();

    fireEvent.keyDown(composer, { key: "Enter" });
    await waitFor(() => {
      expect((composer as HTMLTextAreaElement).value).toBe(`<#${CH_SEC_ID}> `);
    });
  });

  it("omits @everyone from notification popover, supports edit/mobile @ channel autocomplete, and renders #name in previews/saved/search", async () => {
    stubDefaultFetch();
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 375 });
    window.dispatchEvent(new Event("resize"));

    // 1. Notification popover does not mention @everyone
    const { unmount: unmountPopover } = render(
      <QueryClientProvider client={queryClient}>
        <ChannelNotificationPopover
          workspaceId={WS_ID}
          channelId={CH_ID}
          open
          onOpenChange={() => {}}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /channel notification/i }));
    await screen.findByText("Only @mentions and @roles");
    expect(screen.queryByText(/@everyone/)).not.toBeInTheDocument();
    unmountPopover();

    // 2. Edit-mode MessageComposer at 375px mobile supports @ channel autocomplete
    const channels: ChannelDto[] = [
      CHANNEL_FIXTURE,
      { ...CHANNEL_FIXTURE, id: CH_SEC_ID, name: "engineering" },
      { ...CHANNEL_FIXTURE, id: CH_DM_ID, type: "dm", name: null, topic: null, isMember: true },
      {
        ...CHANNEL_FIXTURE,
        id: CH_ARCHIVED_ID,
        name: "old-archive",
        archivedAt: "2026-11-10T00:00:00.000Z",
      },
    ];
    const { unmount: unmountEdit } = render(
      <MessageComposer
        mode="edit"
        workspaceId={WS_ID}
        channelId={CH_ID}
        channelName="general"
        ariaLabel="Edit message"
        initialBody=""
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={[]}
        channels={channels}
        typingNames={[]}
        onJoinChannel={vi.fn()}
        onSendMessage={vi.fn()}
        onSaveEdit={vi.fn()}
        onCancelEdit={vi.fn()}
      />,
    );
    const editBox = screen.getByLabelText("Edit message");
    fireEvent.change(editBox, { target: { value: "@eng", selectionStart: 4 } });
    const editList = await screen.findByRole("listbox", { name: "Mention members" });
    expect(within(editList).getByText("#engineering")).toBeInTheDocument();
    fireEvent.keyDown(editBox, { key: "Enter" });
    await waitFor(() => {
      expect((editBox as HTMLTextAreaElement).value).toBe(`<#${CH_SEC_ID}> `);
    });
    unmountEdit();

    // 3. Message preview & Forward modal show #name, never raw UUID
    const linkedMsg: MessageDto = {
      ...INITIAL_MESSAGES[0]!,
      body: `Check <#${CH_SEC_ID}>`,
      channelLinks: [{ id: CH_SEC_ID, name: "engineering", accessible: true }],
    };
    expect(getMessagePreview(linkedMsg)).toBe("Check #engineering");

    const { unmount: unmountFwd } = render(
      <QueryClientProvider client={queryClient}>
        <ForwardMessageModal
          open={true}
          onOpenChange={vi.fn()}
          workspaceId={WS_ID}
          message={linkedMsg}
        />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Check #engineering")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(CH_SEC_ID))).not.toBeInTheDocument();
    unmountFwd();

    // 4. SavedItemsDrawer & MessageSearchModal render clickable #name and #private-channel
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        const u = String(url);
        if (u.includes("/saved")) {
          return makeJsonResponse({
            items: [
              {
                id: "01936b8e-7c00-7000-8000-000000000301",
                workspaceId: WS_ID,
                userId: USER_ALICE.id,
                messageId: linkedMsg.id,
                note: null,
                createdAt: "2026-11-29T07:00:00.000Z",
                message: {
                  id: linkedMsg.id,
                  channelId: CH_ID,
                  channelName: "general",
                  channelType: "public",
                  body: `Saved <#${CH_SEC_ID}> and <#${CH_ARCHIVED_ID}>`,
                  channelLinks: [
                    { id: CH_SEC_ID, name: "engineering", accessible: true },
                    { id: CH_ARCHIVED_ID, name: null, accessible: false },
                  ],
                  createdAt: "2026-11-29T07:00:00.000Z",
                  author: { id: USER_BOB.id, displayName: USER_BOB.displayName, avatarUrl: null },
                },
              },
            ],
            nextCursor: null,
          });
        }
        if (u.includes("/ai/")) {
          return makeJsonResponse({}, 404);
        }
        if (u.includes("/search")) {
          return makeJsonResponse({
            data: {
              items: [
                {
                  id: linkedMsg.id,
                  channelId: CH_ID,
                  channelName: "general",
                  channelType: "public",
                  author: { id: USER_BOB.id, displayName: USER_BOB.displayName, avatarUrl: null },
                  kind: "user",
                  body: `Found <#${CH_SEC_ID}>`,
                  channelLinks: [{ id: CH_SEC_ID, name: "engineering", accessible: true }],
                  createdAt: "2026-11-29T07:00:00.000Z",
                  attachments: [],
                },
              ],
              nextCursor: null,
              totalMatches: 1,
            },
          });
        }
        return makeJsonResponse({});
      }),
    );

    const onJump = vi.fn();
    const { unmount: unmountSaved } = render(
      <QueryClientProvider client={queryClient}>
        <SavedItemsDrawer workspaceId={WS_ID} onJumpToMessage={onJump} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    const savedPill = await screen.findByTestId("channel-link-pill");
    expect(savedPill).toHaveTextContent("#engineering");
    expect(screen.getByTestId("channel-link-private")).toHaveTextContent("#private-channel");
    fireEvent.click(savedPill);
    expect(onJump).toHaveBeenCalledWith(CH_SEC_ID, linkedMsg.id);
    unmountSaved();

    const onSelectChannel = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <MessageSearchModal
          open={true}
          onOpenChange={vi.fn()}
          workspaceId={WS_ID}
          joinedChannels={channels}
          members={[]}
          onSelectChannel={onSelectChannel}
        />
      </QueryClientProvider>,
    );
    const searchInput = screen.getByPlaceholderText(/Search messages/i);
    fireEvent.change(searchInput, { target: { value: "Found" } });
    const searchPill = await screen.findByTestId("channel-link-pill", {}, { timeout: 3000 });
    expect(searchPill).toHaveTextContent("#engineering");
    fireEvent.click(searchPill);
    expect(onSelectChannel).toHaveBeenCalledWith(CH_SEC_ID);
  });

  it("resolves live WS private channel links immediately for authorized members while keeping #private-channel for inaccessible channels", () => {
    const CH_NO_ACCESS_ID = "01936b8e-7c00-7000-8000-000000000099";
    queryClient.setQueryData<ChannelDto[]>(workspaceKeys.channels(WS_ID), [
      CHANNEL_FIXTURE,
      { ...CHANNEL_FIXTURE, id: CH_SEC_ID, type: "private", name: "secret-ops" },
    ]);
    queryClient.setQueryData<ChannelMessageCache>(messageKeys.channel(WS_ID, CH_ID), {
      messages: [],
      hasMore: false,
      lastSeenSeq: 0,
    });

    const liveMsgId = "01936b8e-7c00-7000-8000-000000000401";
    handleRealtimeFrame({
      v: 1,
      type: "message.created",
      workspaceId: WS_ID,
      channelId: CH_ID,
      data: {
        id: liveMsgId,
        channelId: CH_ID,
        seq: 1,
        authorId: USER_BOB.id,
        author: { displayName: USER_BOB.displayName },
        kind: "user",
        body: `Live <#${CH_SEC_ID}> and <#${CH_NO_ACCESS_ID}>`,
        createdAt: "2026-11-29T08:00:00.000Z",
        editedAt: null,
        deletedAt: null,
        reactions: [],
        mentions: [],
        specialMentions: [],
        channelLinks: [
          { id: CH_SEC_ID, name: null, accessible: false },
          { id: CH_NO_ACCESS_ID, name: null, accessible: false },
        ],
        attachments: [],
        unfurls: [],
      },
    });

    const cache = queryClient.getQueryData<ChannelMessageCache>(messageKeys.channel(WS_ID, CH_ID));
    const stored = cache?.messages.find((m) => m.id === liveMsgId);
    expect(stored?.channelLinks).toEqual([
      { id: CH_SEC_ID, name: "secret-ops", accessible: true },
      { id: CH_NO_ACCESS_ID, name: null, accessible: false },
    ]);

    const { container } = render(
      <FormattedBody
        workspaceId={WS_ID}
        body={`Live <#${CH_SEC_ID}> and <#${CH_NO_ACCESS_ID}>`}
        channelLinks={[
          { id: CH_SEC_ID, name: null, accessible: false },
          { id: CH_NO_ACCESS_ID, name: null, accessible: false },
        ]}
      />,
    );
    expect(container.querySelector('[data-testid="channel-link-pill"]')?.textContent).toBe(
      "#secret-ops",
    );
    expect(container.querySelector('[data-testid="channel-link-private"]')?.textContent).toBe(
      "#private-channel",
    );
  });
});
