import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { MessageAttachments } from "../components/messages/message-attachments";
import { MessageList } from "../components/messages/message-list";
import { ThreadDrawer } from "../components/chat/thread-drawer";
import { queryClient } from "../lib/query-client";
import { threadKeys, type AttachmentDto, type CachedMessage } from "../lib/message-cache";
import { useHiddenMessagesStore } from "../stores/hidden-messages";
import type { ChannelDto, WorkspaceMemberDto } from "../lib/workspace-api";

const photo = (id: string, extra: object = {}) =>
  ({
    id,
    fileName: `${id}.png`,
    fileSize: 1024,
    mimeType: "image/png",
    url: `/files/${id}.png`,
    ...extra,
  }) as AttachmentDto;

const swipe = (el: Element, startX: number, startY: number, endX: number, endY: number) => {
  fireEvent.touchStart(el, {
    touches: [{ clientX: startX, clientY: startY }],
    changedTouches: [{ clientX: startX, clientY: startY }],
  });
  fireEvent.touchEnd(el, {
    touches: [],
    changedTouches: [{ clientX: endX, clientY: endY }],
  });
};

const noop = () => {};
const noopAsync = async () => {};

const members: WorkspaceMemberDto[] = [
  {
    id: "u-1",
    displayName: "Alice",
    avatarUrl: null,
    role: "member",
    joinedAt: "2026-01-01T00:00:00.000Z",
    customRoles: [],
  },
];

function makeMsg(
  id: string,
  seq: number,
  attachments: AttachmentDto[],
  extra: Partial<CachedMessage> = {},
): CachedMessage {
  return {
    id,
    channelId: "ch-1",
    seq,
    authorId: "u-1",
    author: { displayName: "Alice" },
    kind: "user",
    body: `msg ${seq}`,
    createdAt: `2026-01-02T10:${String(seq % 60).padStart(2, "0")}:00.000Z`,
    editedAt: null,
    deletedAt: null,
    reactions: [],
    mentions: [],
    attachments,
    ...extra,
  };
}

function renderMessageList(
  messages: CachedMessage[],
  opts: {
    hasMore?: boolean;
    isLoadingOlder?: boolean;
    onLoadOlder?: () => Promise<void>;
  } = {},
) {
  return render(
    <MessageList
      workspaceId="ws-1"
      messages={messages}
      hasMore={opts.hasMore ?? false}
      isLoading={false}
      isError={false}
      isLoadingOlder={opts.isLoadingOlder ?? false}
      currentUserId="u-1"
      myRole="member"
      isArchived={false}
      members={members}
      initialLastReadId={null}
      hasInitialUnread={false}
      onRetryLoad={noop}
      onLoadOlder={opts.onLoadOlder ?? noopAsync}
      onRetrySend={noop}
      onDiscardPending={noop}
      onSaveEdit={noopAsync}
      onDeleteMessage={noopAsync}
      onToggleReaction={noop}
    />,
  );
}

describe("Photo viewer", () => {
  it("moves between photos without counter or wrap-around, and keeps focus when an arrow disappears", () => {
    render(
      <MessageAttachments
        hasText={false}
        attachments={[
          photo("a"),
          photo("bad", { quarantineStatus: "infected" }),
          photo("b"),
          photo("c"),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview b.png" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("b.png");
    expect(dialog.textContent).not.toMatch(/\d+ of \d+/);

    const nextBtn = screen.getByRole("button", { name: "Next photo" });
    nextBtn.focus();
    fireEvent.click(nextBtn);
    expect(dialog).toHaveTextContent("c.png");
    // No Next on the newest photo; ArrowRight does nothing; focus remains inside dialog
    expect(screen.queryByRole("button", { name: "Next photo" })).not.toBeInTheDocument();
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(dialog).toHaveTextContent("c.png");

    // Swipe left at newest end does nothing
    const imgC = screen.getByRole("img", { name: "c.png" });
    swipe(imgC.parentElement!.parentElement!, 200, 100, 100, 105);
    expect(dialog).toHaveTextContent("c.png");

    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(dialog).toHaveTextContent("b.png");
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(dialog).toHaveTextContent("a.png");
    // No Previous on the oldest photo; ArrowLeft and swipe right do nothing
    expect(screen.queryByRole("button", { name: "Previous photo" })).not.toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(dialog).toHaveTextContent("a.png");
    const imgA = screen.getByRole("img", { name: "a.png" });
    swipe(imgA.parentElement!.parentElement!, 100, 100, 200, 105);
    expect(dialog).toHaveTextContent("a.png");
  });

  it("has no arrows for a single photo", () => {
    render(<MessageAttachments hasText={false} attachments={[photo("a")]} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview a.png" }));
    expect(screen.queryByRole("button", { name: "Next photo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Previous photo" })).not.toBeInTheDocument();
  });

  it("supports touch swipe left/right when >1 photo at 100% zoom, and ignores vertical, single, or zoomed swipes", () => {
    const { unmount } = render(
      <MessageAttachments hasText={false} attachments={[photo("a"), photo("b"), photo("c")]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview a.png" }));
    const dialog = screen.getByRole("dialog");
    const img = screen.getByRole("img", { name: "a.png" });
    const touchTarget = img.parentElement!.parentElement!;

    expect(dialog).toHaveTextContent("a.png");

    // Swipe left -> next photo
    swipe(touchTarget, 200, 100, 120, 105);
    expect(dialog).toHaveTextContent("b.png");

    // Swipe right -> previous photo
    swipe(touchTarget, 100, 100, 180, 105);
    expect(dialog).toHaveTextContent("a.png");

    // Vertical move -> stays on a.png
    swipe(touchTarget, 150, 100, 160, 220);
    expect(dialog).toHaveTextContent("a.png");

    // Zoomed photo -> swipe ignored
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    swipe(touchTarget, 200, 100, 100, 105);
    expect(dialog).toHaveTextContent("a.png");

    unmount();

    // Single photo -> swipe does nothing
    render(<MessageAttachments hasText={false} attachments={[photo("only")]} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview only.png" }));
    const singleImg = screen.getByRole("img", { name: "only.png" });
    const singleTarget = singleImg.parentElement!.parentElement!;
    swipe(singleTarget, 200, 100, 100, 105);
    expect(screen.getByRole("dialog")).toHaveTextContent("only.png");
  });

  it("navigates across messages, skips text-only/infected/deleted/hidden/pending messages, and stays on open photo when new messages arrive", () => {
    useHiddenMessagesStore.setState({ byUser: { "u-1": ["m-hidden"] } });
    try {
      const m1 = makeMsg("m-1", 1, [photo("p1"), photo("p2")]);
      const mText = makeMsg("m-2", 2, []);
      const mDeleted = makeMsg("m-del", 3, [photo("p-del")], {
        deletedAt: "2026-01-02T10:03:00.000Z",
      });
      const mHidden = makeMsg("m-hidden", 4, [photo("p-hidden")]);
      const mPending = makeMsg("m-pend", 5, [photo("p-pend")], {
        optimisticStatus: "pending",
      });
      const m3 = makeMsg("m-3", 6, [
        photo("p-bad", { quarantineStatus: "infected" }),
        photo("p3"),
        photo("p4"),
      ]);

      const { rerender } = renderMessageList([m1, mText, mDeleted, mHidden, mPending, m3]);

      fireEvent.click(screen.getByRole("button", { name: "Preview p2.png" }));
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveTextContent("p2.png");

      // Next from last photo of m1 skips text-only/deleted/hidden/pending/infected -> p3 of m3
      fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
      expect(dialog).toHaveTextContent("p3.png");

      // Previous goes back to p2 of m1
      fireEvent.click(screen.getByRole("button", { name: "Previous photo" }));
      expect(dialog).toHaveTextContent("p2.png");

      // New message arriving does not change open photo (stays p2) and new photo becomes reachable
      const m4 = makeMsg("m-4", 7, [photo("p5")]);
      rerender(
        <MessageList
          workspaceId="ws-1"
          messages={[m1, mText, mDeleted, mHidden, mPending, m3, m4]}
          hasMore={false}
          isLoading={false}
          isError={false}
          isLoadingOlder={false}
          currentUserId="u-1"
          myRole="member"
          isArchived={false}
          members={members}
          initialLastReadId={null}
          hasInitialUnread={false}
          onRetryLoad={noop}
          onLoadOlder={noopAsync}
          onRetrySend={noop}
          onDiscardPending={noop}
          onSaveEdit={noopAsync}
          onDeleteMessage={noopAsync}
          onToggleReaction={noop}
        />,
      );
      expect(dialog).toHaveTextContent("p2.png");
      fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
      fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
      fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
      expect(dialog).toHaveTextContent("p5.png");
    } finally {
      useHiddenMessagesStore.setState({ byUser: {} });
    }
  });

  it("loads older pages on Previous when hasMore is true (skipping empty pages) and stays on current photo on failure", async () => {
    const initialMsgs = [makeMsg("m-3", 3, [photo("p-new")])];
    const page1Msgs = [makeMsg("m-2", 2, [])]; // page with no photos
    const page2Msgs = [makeMsg("m-1", 1, [photo("p-old-1"), photo("p-old-2")])];

    let callCount = 0;
    let shouldFail = false;

    function Harness() {
      const [msgs, setMsgs] = useState(initialMsgs);
      const [hasMore, setHasMore] = useState(true);
      const [loading, setLoading] = useState(false);

      const handleLoadOlder = async () => {
        setLoading(true);
        try {
          callCount += 1;
          if (shouldFail) {
            return;
          }
          if (callCount === 1) {
            setMsgs((prev) => [...page1Msgs, ...prev]);
          } else {
            setMsgs((prev) => [...page2Msgs, ...prev]);
            setHasMore(false);
          }
        } finally {
          setLoading(false);
        }
      };

      return (
        <MessageList
          workspaceId="ws-1"
          messages={msgs}
          hasMore={hasMore}
          isLoading={false}
          isError={false}
          isLoadingOlder={loading}
          currentUserId="u-1"
          myRole="member"
          isArchived={false}
          members={members}
          initialLastReadId={null}
          hasInitialUnread={false}
          onRetryLoad={noop}
          onLoadOlder={handleLoadOlder}
          onRetrySend={noop}
          onDiscardPending={noop}
          onSaveEdit={noopAsync}
          onDeleteMessage={noopAsync}
          onToggleReaction={noop}
        />
      );
    }

    // 1. Test failed load stays on current photo without looping
    shouldFail = true;
    const { unmount } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Preview p-new.png" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Previous photo" }));
    await waitFor(() => expect(callCount).toBe(1));
    expect(dialog).toHaveTextContent("p-new.png");
    unmount();

    // 2. Test multi-page load (empty page1 -> page2 with photos -> shows p-old-2)
    callCount = 0;
    shouldFail = false;
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Preview p-new.png" }));
    const dialog2 = screen.getByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Previous photo" }));
    await waitFor(() => expect(dialog2).toHaveTextContent("p-old-2.png"));
    expect(callCount).toBe(2);
  });

  it("navigates parent and replies in ThreadDrawer only, and Escape closes only the photo", async () => {
    const onCloseThread = vi.fn();
    const parent = makeMsg("p-1", 1, [photo("tp1")]);
    const reply1 = makeMsg("r-1", 2, [photo("tp2")], { parentId: "p-1" });
    const channel: ChannelDto = {
      id: "ch-1",
      workspaceId: "ws-1",
      type: "public",
      name: "general",
      topic: null,
      createdBy: "u-1",
      archivedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      isMember: true,
    };

    queryClient.setQueryData(threadKeys.detail("ws-1", "ch-1", "p-1"), {
      parentMessage: parent,
      replies: [reply1],
      nextCursor: null,
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ThreadDrawer
          workspaceId="ws-1"
          channel={channel}
          parentId="p-1"
          currentUserId="u-1"
          members={members}
          onClose={onCloseThread}
        />
      </QueryClientProvider>,
    );

    const drawer = await screen.findByTestId("thread-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: "Preview tp1.png" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("tp1.png");

    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(dialog).toHaveTextContent("tp2.png");
    expect(screen.queryByRole("button", { name: "Next photo" })).not.toBeInTheDocument();

    // Escape closes only the photo, not the thread
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onCloseThread).not.toHaveBeenCalled();
    expect(screen.getByTestId("thread-drawer")).toBeInTheDocument();
  });

  it("restores bottom scroll position after loading older pages in the photo viewer and closing with Escape", async () => {
    const initialMsgs = [makeMsg("m-new", 2, [photo("p-new")])];
    const olderMsgs = [makeMsg("m-old", 1, [photo("p-old")])];

    function Harness() {
      const [msgs, setMsgs] = useState(initialMsgs);
      const [hasMore, setHasMore] = useState(true);

      const handleLoadOlder = async () => {
        setMsgs((prev) => [...olderMsgs, ...prev]);
        setHasMore(false);
      };

      return (
        <MessageList
          workspaceId="ws-1"
          messages={msgs}
          hasMore={hasMore}
          isLoading={false}
          isError={false}
          isLoadingOlder={false}
          currentUserId="u-1"
          myRole="member"
          isArchived={false}
          members={members}
          initialLastReadId={null}
          hasInitialUnread={false}
          onRetryLoad={noop}
          onLoadOlder={handleLoadOlder}
          onRetrySend={noop}
          onDiscardPending={noop}
          onSaveEdit={noopAsync}
          onDeleteMessage={noopAsync}
          onToggleReaction={noop}
        />
      );
    }

    render(<Harness />);
    const scrollContainer = screen.getByTestId("virtualized-message-container")
      .parentElement as HTMLDivElement;
    // Simulate scrolled to bottom before opening viewer
    Object.defineProperty(scrollContainer, "scrollHeight", {
      configurable: true,
      get: () => 1200,
    });
    Object.defineProperty(scrollContainer, "clientHeight", {
      configurable: true,
      get: () => 600,
    });
    scrollContainer.scrollTop = 600;
    fireEvent.scroll(scrollContainer);

    fireEvent.click(screen.getByRole("button", { name: "Preview p-new.png" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Previous photo" }));
    await waitFor(() => expect(dialog).toHaveTextContent("p-old.png"));

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(scrollContainer.scrollTop).toBeGreaterThanOrEqual(600));
    expect(screen.getByText("msg 2")).toBeInTheDocument();
  });
});
