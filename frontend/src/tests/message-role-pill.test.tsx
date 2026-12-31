import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageList } from "../components/messages/message-list";
import type { CachedMessage } from "../lib/message-cache";
import type { WorkspaceMemberDto } from "../lib/workspace-api";

const noopAsync = async () => {};
const noop = () => {};

const members: WorkspaceMemberDto[] = [
  {
    id: "user-mod",
    displayName: "Marcus Vance",
    avatarUrl: null,
    role: "member",
    joinedAt: "2026-01-01T00:00:00.000Z",
    customRoles: [{ id: "role-mod", name: "Moderator", color: "#f59e0b" }],
  },
  {
    id: "user-plain",
    displayName: "Devon Brooks",
    avatarUrl: null,
    role: "member",
    joinedAt: "2026-01-01T00:00:00.000Z",
    customRoles: [],
  },
];

const messages: CachedMessage[] = [
  {
    id: "msg-1",
    channelId: "chan-1",
    authorId: "user-mod",
    author: { displayName: "Marcus Vance" },
    kind: "user",
    body: "Please keep threads tidy.",
    createdAt: "2026-01-02T10:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    reactions: [],
    mentions: [],
  },
  {
    id: "msg-2",
    channelId: "chan-1",
    authorId: "user-plain",
    author: { displayName: "Devon Brooks" },
    kind: "user",
    body: "Sounds good!",
    createdAt: "2026-01-02T10:01:00.000Z",
    editedAt: null,
    deletedAt: null,
    reactions: [],
    mentions: [],
  },
  {
    id: "msg-3",
    channelId: "chan-1",
    authorId: "user-plain",
    author: { displayName: "Devon Brooks" },
    kind: "system",
    body: "joined the channel",
    createdAt: "2026-01-02T10:02:00.000Z",
    editedAt: null,
    deletedAt: null,
    reactions: [],
    mentions: [],
  },
  {
    id: "msg-4",
    channelId: "chan-1",
    authorId: "bot-github-webhook",
    author: { displayName: "GitHub Bot" },
    kind: "user",
    body: "PR #42 merged into main.",
    createdAt: "2026-01-02T10:03:00.000Z",
    editedAt: null,
    deletedAt: null,
    reactions: [],
    mentions: [],
  },
];

describe("MessageList inline role pill", () => {
  it("renders colored uppercase custom role pill for members with a role and skips it for plain members, system messages, and bots", () => {
    const { container } = render(
      <MessageList
        workspaceId="ws-1"
        messages={messages}
        hasMore={false}
        isLoading={false}
        isError={false}
        isLoadingOlder={false}
        currentUserId="user-plain"
        myRole="member"
        isArchived={false}
        members={members}
        initialLastReadId={null}
        hasInitialUnread={false}
        onRetryLoad={vi.fn()}
        onLoadOlder={noopAsync}
        onRetrySend={noop}
        onDiscardPending={noop}
        onSaveEdit={noopAsync}
        onDeleteMessage={noopAsync}
        onToggleReaction={noop}
      />,
    );

    const modMessage = container.querySelector('[data-message-id="msg-1"]') as HTMLElement;
    expect(modMessage).toBeTruthy();
    const pill = within(modMessage).getByText("Moderator");
    expect(pill).toHaveClass("uppercase");
    expect(pill).toHaveStyle({ color: "#f59e0b" });

    const plainMessage = container.querySelector('[data-message-id="msg-2"]') as HTMLElement;
    expect(plainMessage).toBeTruthy();
    expect(within(plainMessage).queryByText("Moderator")).toBeNull();
    expect(within(plainMessage).getByText("Devon Brooks")).toBeInTheDocument();

    expect(screen.getByText(/joined the channel/)).toBeInTheDocument();

    const botMessage = container.querySelector('[data-message-id="msg-4"]') as HTMLElement;
    expect(botMessage).toBeTruthy();
    expect(within(botMessage).getByText("GitHub Bot")).toBeInTheDocument();
    expect(within(botMessage).queryByText("Moderator")).toBeNull();
  });

  it("shows the message actions after a hold on a touch screen, not after a tap or a scroll", () => {
    vi.useFakeTimers();
    const vibrate = vi.fn();
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
    try {
      const { container } = render(
        <MessageList
          workspaceId="ws-1"
          messages={messages}
          hasMore={false}
          isLoading={false}
          isError={false}
          isLoadingOlder={false}
          currentUserId="user-mod"
          myRole="member"
          isArchived={false}
          members={members}
          initialLastReadId={null}
          hasInitialUnread={false}
          onRetryLoad={vi.fn()}
          onLoadOlder={noopAsync}
          onRetrySend={noop}
          onDiscardPending={noop}
          onSaveEdit={noopAsync}
          onDeleteMessage={noopAsync}
          onToggleReaction={noop}
        />,
      );
      const msgRow = container.querySelector('[data-message-id="msg-1"]') as HTMLElement;
      const toolbar = within(msgRow).getByRole("group", { name: "Message actions" });
      const touch = { pointerType: "touch", isPrimary: true, clientX: 50, clientY: 50 };
      const wait = () => act(() => void vi.advanceTimersByTime(600));

      // Tap
      fireEvent.pointerDown(msgRow, touch);
      fireEvent.pointerUp(msgRow, touch);
      fireEvent.click(msgRow);
      wait();
      expect(toolbar).toHaveClass("opacity-0");

      // Scroll
      fireEvent.pointerDown(msgRow, touch);
      fireEvent.pointerMove(msgRow, { ...touch, clientY: 90 });
      wait();
      expect(toolbar).toHaveClass("opacity-0");
      expect(vibrate).not.toHaveBeenCalled();

      // Hold; the click of the lifted finger must not close it again
      fireEvent.pointerDown(msgRow, touch);
      wait();
      expect(vibrate).toHaveBeenCalledTimes(1);
      fireEvent.pointerUp(msgRow, touch);
      fireEvent.click(msgRow);
      expect(toolbar).toHaveClass("opacity-100");
      fireEvent.pointerDown(within(toolbar).getByRole("button", { name: "More actions" }), touch);
      fireEvent.click(within(toolbar).getByRole("button", { name: "More actions" }));
      expect(screen.getByRole("menuitem", { name: "Message info" })).toBeInTheDocument();
      fireEvent.click(within(toolbar).getByRole("button", { name: "More actions" }));

      // A tap anywhere in the chat closes it
      fireEvent.pointerDown(msgRow, touch);
      fireEvent.pointerUp(msgRow, touch);
      fireEvent.click(msgRow);
      expect(toolbar).toHaveClass("opacity-0");
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(navigator, "vibrate");
    }
  });
});
