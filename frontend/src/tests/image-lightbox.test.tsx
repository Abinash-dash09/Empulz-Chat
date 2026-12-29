import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MessageAttachments } from "../components/messages/message-attachments";
import type { AttachmentDto } from "../lib/message-cache";

const photo = (id: string, extra: object = {}) =>
  ({
    id,
    fileName: `${id}.png`,
    fileSize: 1024,
    mimeType: "image/png",
    url: `/files/${id}.png`,
    ...extra,
  }) as AttachmentDto;

describe("Photo viewer", () => {
  it("moves between the photos of a message with the arrows and the keyboard", () => {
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
    expect(dialog).toHaveTextContent("b.png2 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(dialog).toHaveTextContent("c.png3 of 3");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(dialog).toHaveTextContent("a.png1 of 3");
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(dialog).toHaveTextContent("c.png3 of 3");
  });

  it("has no arrows for a single photo", () => {
    render(<MessageAttachments hasText={false} attachments={[photo("a")]} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview a.png" }));
    expect(screen.queryByRole("button", { name: "Next photo" })).not.toBeInTheDocument();
  });

  it("supports touch swipe left/right when >1 photo at 100% zoom, and ignores vertical, single, or zoomed swipes", () => {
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

    const { unmount } = render(
      <MessageAttachments hasText={false} attachments={[photo("a"), photo("b"), photo("c")]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview a.png" }));
    const dialog = screen.getByRole("dialog");
    const img = screen.getByRole("img", { name: "a.png" });
    const touchTarget = img.parentElement!.parentElement!;

    expect(dialog).toHaveTextContent("a.png1 of 3");

    // Swipe left -> next photo
    swipe(touchTarget, 200, 100, 120, 105);
    expect(dialog).toHaveTextContent("b.png2 of 3");

    // Swipe right -> previous photo
    swipe(touchTarget, 100, 100, 180, 105);
    expect(dialog).toHaveTextContent("a.png1 of 3");

    // Vertical move -> stays on a.png
    swipe(touchTarget, 150, 100, 160, 220);
    expect(dialog).toHaveTextContent("a.png1 of 3");

    // Zoomed photo -> swipe ignored
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    swipe(touchTarget, 200, 100, 100, 105);
    expect(dialog).toHaveTextContent("a.png1 of 3");

    unmount();

    // Single photo -> swipe does nothing
    render(<MessageAttachments hasText={false} attachments={[photo("only")]} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview only.png" }));
    const singleImg = screen.getByRole("img", { name: "only.png" });
    const singleTarget = singleImg.parentElement!.parentElement!;
    swipe(singleTarget, 200, 100, 100, 105);
    expect(screen.getByRole("dialog")).toHaveTextContent("only.png");
  });
});
