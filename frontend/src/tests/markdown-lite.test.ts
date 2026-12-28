import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { parseMarkdownLite, toSafeHttpUrl } from "../lib/markdown-lite";
import { FormattedBody } from "../components/messages/formatted-body";

describe("markdown-lite AST parser and renderer", () => {
  it("parses paragraphs, bold, italic, strike, inline code, fenced code blocks, blockquotes, mentions, and safe http/https links", () => {
    const sample = [
      "> Quoted **bold** and *italic* and ~~gone~~ with `const x = 1`",
      "",
      "Hey @Alice Tester and @Bob, check https://example.com/docs?a=1 and [site](http://localhost:5173/test).",
      "",
      "```ts",
      "const safe = true;",
      "```",
    ].join("\n");

    const ast = parseMarkdownLite(sample, {
      mentionTargets: [
        { userId: "u-1", displayName: "Alice Tester" },
        { userId: "u-2", displayName: "Bob" },
      ],
    });

    expect(ast[0]?.type).toBe("blockquote");
    expect(ast[1]?.type).toBe("paragraph");
    expect(ast[2]).toEqual({
      type: "code_block",
      language: "ts",
      code: "const safe = true;",
    });

    const { container } = render(
      React.createElement(FormattedBody, {
        body: sample,
        currentUserId: "u-1",
        mentionTargets: [
          { userId: "u-1", displayName: "Alice Tester" },
          { userId: "u-2", displayName: "Bob" },
        ],
      }),
    );

    expect(container.querySelector("blockquote")).toBeInTheDocument();
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector("em")?.textContent).toBe("italic");
    expect(container.querySelector("del")?.textContent).toBe("gone");
    expect(screen.getByText("const x = 1").tagName).toBe("CODE");
    expect(container.querySelector("pre code")?.textContent).toBe("const safe = true;");

    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", "https://example.com/docs?a=1");
    expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[1]).toHaveAttribute("href", "http://localhost:5173/test");

    // Current-user mention highlighted distinctly from other mention
    const myMention = screen.getByText("@Alice Tester");
    const bobMention = screen.getByText("@Bob");
    expect(myMention.className).toContain("bg-mention");
    expect(bobMention.className).not.toContain("bg-mention");
  });

  it("rejects javascript:, data:, vbscript:, and relative URLs, rendering them strictly as plain text", () => {
    expect(toSafeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(toSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(toSafeHttpUrl("vbscript:msgbox(1)")).toBeNull();
    expect(toSafeHttpUrl("/relative/path")).toBeNull();

    const hostile =
      "Try javascript:alert(1) or data:text/html,<script>1</script> or [click](javascript:evil()) or [d](data:text/plain,hi) or [v](vbscript:run)";

    const { container } = render(React.createElement(FormattedBody, { body: hostile }));

    // ZERO <a> elements produced for unsafe schemes
    expect(container.querySelectorAll("a")).toHaveLength(0);
    expect(container.textContent).toContain("javascript:alert(1)");
    expect(container.textContent).toContain("data:text/html");
  });

  it("treats @channel and @everyone as plain text while parsing @here and ignoring email/code tokens", () => {
    const body =
      "Heads up @channel and @here and @everyone! Ignore `inside @here` and mail@here.com";
    const ast = parseMarkdownLite(body);
    const para = ast[0];
    expect(para?.type).toBe("paragraph");
    if (para?.type === "paragraph") {
      const broadcasts = para.inlines.filter((n) => n.type === "broadcast_mention");
      expect(broadcasts).toEqual([{ type: "broadcast_mention", handle: "here" }]);
    }

    const { container } = render(React.createElement(FormattedBody, { body }));
    const pills = container.querySelectorAll('[data-testid="broadcast-mention-pill"]');
    expect(pills).toHaveLength(1);
    expect(pills[0]?.textContent).toBe("@here");
    expect(container.textContent).toContain("@channel");
    expect(container.textContent).toContain("@everyone");
  });

  it("renders <#channelId> as clickable #name when accessible and non-clickable #private-channel otherwise", () => {
    const chPublic = "01936b8e-7c00-7000-8000-000000000020";
    const chSecret = "01936b8e-7c00-7000-8000-000000000099";
    const body = `Check <#${chPublic}> and <#${chSecret}> please`;
    const onChannelClick = vi.fn();

    const { container } = render(
      React.createElement(FormattedBody, {
        body,
        channelLinks: [
          { id: chPublic, name: "engineering", accessible: true },
          { id: chSecret, name: null, accessible: false },
        ],
        onChannelClick,
      }),
    );

    const openPill = container.querySelector('[data-testid="channel-link-pill"]');
    const privatePill = container.querySelector('[data-testid="channel-link-private"]');
    expect(openPill?.tagName).toBe("BUTTON");
    expect(openPill?.textContent).toBe("#engineering");
    expect(privatePill?.tagName).toBe("SPAN");
    expect(privatePill?.textContent).toBe("#private-channel");
    (openPill as HTMLButtonElement).click();
    expect(onChannelClick).toHaveBeenCalledWith(chPublic);
  });

  it("renders bullet lists, ordered lists, headings, and underline formatting", () => {
    const body = [
      "# Main Heading",
      "## Sub Heading",
      "### Small Heading",
      "Text with <u>underlined</u> and ~struck~ words.",
      "- First bullet",
      "- Second bullet",
      "1. First step",
      "2. Second step",
    ].join("\n");

    const { container } = render(React.createElement(FormattedBody, { body }));
    expect(container.querySelector("h1")?.textContent).toBe("Main Heading");
    expect(container.querySelector("h2")?.textContent).toBe("Sub Heading");
    expect(container.querySelector("h3")?.textContent).toBe("Small Heading");
    expect(container.querySelector("span.underline")?.textContent).toBe("underlined");
    expect(container.querySelector("del")?.textContent).toBe("struck");

    const ul = container.querySelector("ul");
    expect(ul).not.toBeNull();
    expect(ul?.className).toContain("list-disc");
    const ulItems = ul?.querySelectorAll("li");
    expect(ulItems).toHaveLength(2);
    expect(ulItems?.[0]?.textContent).toBe("First bullet");
    expect(ulItems?.[1]?.textContent).toBe("Second bullet");

    const ol = container.querySelector("ol");
    expect(ol).not.toBeNull();
    expect(ol?.className).toContain("list-decimal");
    const olItems = ol?.querySelectorAll("li");
    expect(olItems).toHaveLength(2);
  });
});
