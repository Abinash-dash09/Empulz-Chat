import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { isValidReactionEmoji } from "@empulz/shared";
import emojiData from "../assets/emoji-data.json";
import { EmojiPicker } from "../components/messages/emoji-picker";
import { celebrationColors } from "../lib/celebrations";

describe("celebrationColors", () => {
  it.each([
    "Happy New Year!",
    "happy new year everyone 🎉",
    "HAPPY   NEW YEAR 2027",
    "Wish you a very happy and prosperous new year",
    "Happy Republic Day",
    "happy independence day team",
    "Jai Hind",
    "गणतंत्र दिवस की शुभकामनाएं",
    "Happy Diwali",
    "Merry Christmas",
    "Eid Mubarak",
    "happy birthday Tauqeer",
    "happy teachers day",
    "Congratulations!",
  ])("celebrates %s", (text) => {
    expect(celebrationColors(text)).not.toBeNull();
  });

  it.each([
    "the new year plan is ready",
    "republic day is a holiday",
    "happy to help",
    "Happy Monday",
    "happy friday all",
    "unhappy new yearly report",
    "",
    null,
  ])("ignores %s", (text) => {
    expect(celebrationColors(text)).toBeNull();
  });

  it("uses the colours of the flag for Republic Day", () => {
    expect(celebrationColors("Happy Republic Day")).toContain("#ff9933");
    expect(celebrationColors("Happy New Year")).not.toContain("#ff9933");
  });
});

describe("Emoji picker with all emojis", () => {
  it("only offers emojis that the server accepts as a reaction", () => {
    const emojis = emojiData.flatMap((g) => g.emojis.map((line) => line.split("|")[0]!));
    expect(emojis.length).toBeGreaterThan(1800);
    expect(emojis.filter((e) => !isValidReactionEmoji(e))).toEqual([]);
  });

  it("finds an emoji by a word and shows a category", async () => {
    const onSelect = vi.fn();
    render(<EmojiPicker onSelect={onSelect} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Animals" }));
    expect(screen.getByRole("button", { name: /emoji elephant/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search emoji"), { target: { value: "birthday" } });
    fireEvent.click(screen.getByRole("button", { name: /emoji birthday cake/i }));
    expect(onSelect).toHaveBeenCalledWith("🎂");
    // A popular emoji is found by its other words too
    fireEvent.change(screen.getByLabelText("Search emoji"), { target: { value: "laugh" } });
    expect(screen.getByRole("button", { name: /emoji joy/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search emoji"), { target: { value: "zzzz" } });
    expect(screen.getByText("No matching emojis")).toBeInTheDocument();
  });
});
