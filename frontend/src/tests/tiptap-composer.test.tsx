import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageComposer } from "../components/messages/message-composer";
import type { WorkspaceMemberDto } from "../lib/workspace-api";

const members: WorkspaceMemberDto[] = [
  {
    id: "user-bob",
    displayName: "Bob Builder",
    avatarUrl: null,
    role: "member",
    joinedAt: "2026-01-01T00:00:00.000Z",
  },
];

describe("TipTap MessageComposer", () => {
  it("a) renders and serializes markdown formatting (bold, italic, strike, inline code, code block, blockquote, lists)", async () => {
    const onSendMessage = vi.fn();

    render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="general"
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={onSendMessage}
      />,
    );

    const textbox = screen.getByRole("textbox", { name: "Message #general" });
    fireEvent.change(textbox, {
      target: {
        value:
          "**bold** *italic* ~strike~ `code`\n> quote\n- item one\n1. step one\n```\nconst x = 1;\n```",
      },
    });

    await waitFor(() => {
      expect(textbox.querySelector("strong")?.textContent).toBe("bold");
      expect(textbox.querySelector("em")?.textContent).toBe("italic");
      expect(textbox.querySelector("s")?.textContent).toBe("strike");
      expect(textbox.querySelector("code")?.textContent).toBe("code");
      expect(textbox.querySelector("blockquote")).not.toBeNull();
      expect(textbox.querySelector("ul li")).not.toBeNull();
      expect(textbox.querySelector("ol li")).not.toBeNull();
      expect(textbox.querySelector("pre code")?.textContent).toContain("const x = 1;");
    });

    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: false });
    expect(onSendMessage).toHaveBeenCalledTimes(1);
    const sentBody = onSendMessage.mock.calls[0]![0] as string;
    expect(sentBody).toContain("**bold**");
    expect(sentBody).toContain("*italic*");
    expect(sentBody).toContain("~strike~");
    expect(sentBody).toContain("`code`");
    expect(sentBody).toContain("> quote");
    expect(sentBody).toContain("- item one");
    expect(sentBody).toContain("1. step one");
    expect(sentBody).toContain("const x = 1;");
  });

  it("b) sends on Enter and inserts newline on Shift+Enter", () => {
    const onSendMessage = vi.fn();

    render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="general"
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={onSendMessage}
      />,
    );

    const textbox = screen.getByRole("textbox", { name: "Message #general" });
    fireEvent.change(textbox, { target: { value: "Line 1" } });

    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true });
    expect(onSendMessage).not.toHaveBeenCalled();

    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: false });
    expect(onSendMessage).toHaveBeenCalledTimes(1);
    expect(onSendMessage.mock.calls[0]![0]).toBe("Line 1");
  });

  it("c) opens @mention popup and inserts mention node and userId on selection", async () => {
    const onSendMessage = vi.fn();

    render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="general"
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={onSendMessage}
      />,
    );

    const textbox = screen.getByRole("textbox", { name: "Message #general" });
    fireEvent.change(textbox, { target: { value: "Hey @Bo", selectionStart: 7 } });

    const listbox = await screen.findByRole("listbox", { name: "Mention members" });
    expect(listbox).toBeInTheDocument();

    const bobOption = screen.getByRole("option", { name: /Bob Builder/i });
    fireEvent.click(bobOption);

    await waitFor(() => {
      expect(textbox.textContent).toContain("@Bob Builder");
    });

    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: false });
    expect(onSendMessage).toHaveBeenCalledTimes(1);
    expect(onSendMessage.mock.calls[0]![0]).toContain("@Bob Builder");
    expect(onSendMessage.mock.calls[0]![1]).toEqual(["user-bob"]);
  });

  it("d) restores rich-text content and attachments back into TipTap on 5s Undo", async () => {
    const onSendMessage = vi.fn();

    render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="general"
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        restoredDraft={{
          id: 1,
          body: "**Restored bold** `snippet`",
          attachments: [
            {
              id: "att-1",
              fileName: "report.pdf",
              fileSize: 1024,
              mimeType: "application/pdf",
              url: "/uploads/report.pdf",
              createdAt: "2026-01-02T10:00:00.000Z",
            },
          ],
        }}
        onSendMessage={onSendMessage}
      />,
    );

    const textbox = screen.getByRole("textbox", { name: "Message #general" });
    await waitFor(() => {
      expect(textbox.querySelector("strong")?.textContent).toBe("Restored bold");
      expect(textbox.querySelector("code")?.textContent).toBe("snippet");
      expect(screen.getByText("report.pdf")).toBeInTheDocument();
    });

    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: false });
    expect(onSendMessage).toHaveBeenCalledWith(
      "**Restored bold** `snippet`",
      [],
      ["att-1"],
      expect.arrayContaining([expect.objectContaining({ id: "att-1", fileName: "report.pdf" })]),
    );
  });

  it("e) opens Privacy popover on click and closes on Escape and outside click", async () => {
    render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="general"
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={vi.fn()}
      />,
    );

    const plusBtn = screen.getByTestId("attachment-button");
    fireEvent.click(plusBtn);
    const privacyBtn = screen.getByRole("menuitem", {
      name: "Secret and ephemeral message options",
    });
    expect(privacyBtn).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("dialog", { name: "Secret and ephemeral message options" }),
    ).toBeNull();

    // Open popover on click
    fireEvent.click(privacyBtn);
    expect(
      screen.getByRole("dialog", { name: "Secret and ephemeral message options" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/One-Time Secret/i)).toBeInTheDocument();

    // Close on Escape
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "Secret and ephemeral message options" }),
    ).toBeNull();

    // Re-open and close on outside click
    fireEvent.click(plusBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "Secret and ephemeral message options" }));
    expect(
      screen.getByRole("dialog", { name: "Secret and ephemeral message options" }),
    ).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(
      screen.queryByRole("dialog", { name: "Secret and ephemeral message options" }),
    ).toBeNull();
  });

  it("f) opens the schedule screen from the arrow and closes it on Escape", async () => {
    render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="general"
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={vi.fn()}
        onScheduleMessage={vi.fn(async () => {})}
      />,
    );

    const textbox = screen.getByRole("textbox", { name: "Message #general" });
    fireEvent.input(textbox, { target: { textContent: "Hello later" } });

    const scheduleBtn = screen.getByRole("button", { name: "Schedule message" });
    await waitFor(() => expect(scheduleBtn).not.toBeDisabled());
    fireEvent.click(scheduleBtn);
    const dialog = screen.getByRole("dialog", { name: "Schedule message" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("f2) schedules from a hold on Send, which does not send, and refuses a time that has passed", async () => {
    const onSend = vi.fn();
    const onSchedule = vi.fn(async (_body: string, _scheduledFor: string) => {});
    render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="general"
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={onSend}
        onScheduleMessage={onSchedule}
      />,
    );
    const textbox = screen.getByRole("textbox", { name: "Message #general" });
    fireEvent.input(textbox, { target: { textContent: "Hello later" } });
    const send = screen.getByRole("button", { name: "Send message" });
    await waitFor(() => expect(send).not.toBeDisabled());

    fireEvent.pointerDown(send, { button: 0 });
    await screen.findByRole("dialog", { name: "Schedule message" });
    fireEvent.pointerUp(send);
    fireEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();

    // Midnight at the start of today
    // By text: options on the back of a wheel are hidden, which ones depends on the time of day
    const pick = (wheel: string, option: string) =>
      fireEvent.click(within(screen.getByRole("listbox", { name: wheel })).getByText(option));
    pick("Day", "Today");
    pick("Hour", "12");
    pick("Minute", "00");
    pick("AM or PM", "AM");
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    expect(screen.getByRole("alert")).toHaveTextContent("That time has passed");
    expect(onSchedule).not.toHaveBeenCalled();

    // The next day at 5:30 PM
    const dayWheel = screen.getByRole("listbox", { name: "Day" });
    fireEvent.click(within(dayWheel).getAllByRole("option", { hidden: true })[1]!);
    pick("Hour", "5");
    pick("Minute", "30");
    pick("AM or PM", "PM");
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    const expected = new Date();
    expected.setDate(expected.getDate() + 1);
    expected.setHours(17, 30, 0, 0);
    await waitFor(() =>
      expect(onSchedule).toHaveBeenCalledWith("Hello later", expected.toISOString()),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("g) toggles Aa formatting toolbar and renders Bold, Italic, Underline, and Aa text style", () => {
    render(
      <MessageComposer
        workspaceId="ws-1"
        channelName="general"
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={vi.fn()}
      />,
    );

    expect(screen.queryByRole("toolbar", { name: "Formatting toolbar" })).toBeNull();
    const aaBtn = screen.getByRole("button", { name: "Toggle formatting toolbar" });
    fireEvent.click(aaBtn);
    expect(screen.getByRole("toolbar", { name: "Formatting toolbar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Italic" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Underline" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Text style" })).toBeInTheDocument();
  });

  it("h) pre-fills formatting in edit mode and saves edited markdown", async () => {
    const onSaveEdit = vi.fn();
    const onCancelEdit = vi.fn();

    render(
      <MessageComposer
        mode="edit"
        workspaceId="ws-1"
        channelName="message"
        ariaLabel="Edit message"
        initialBody={"**Bold** <u>Under</u>\n- Item A\n- Item B"}
        onSaveEdit={onSaveEdit}
        onCancelEdit={onCancelEdit}
        isArchived={false}
        isMember={true}
        isJoining={false}
        members={members}
        typingNames={[]}
        onJoinChannel={async () => {}}
        onSendMessage={vi.fn()}
      />,
    );

    const textbox = screen.getByRole("textbox", { name: "Edit message" });
    await waitFor(() => {
      expect(textbox.querySelector("strong")?.textContent).toBe("Bold");
      expect(textbox.querySelector("u")?.textContent).toBe("Under");
      expect(textbox.querySelectorAll("ul li")).toHaveLength(2);
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSaveEdit).toHaveBeenCalledTimes(1);
    expect(onSaveEdit.mock.calls[0]![0]).toContain("- Item A");
    expect(onSaveEdit.mock.calls[0]![0]).toContain("- Item B");
  });
});
