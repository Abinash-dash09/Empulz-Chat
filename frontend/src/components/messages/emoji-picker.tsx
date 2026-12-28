import React, { useEffect, useMemo, useRef, useState } from "react";

interface EmojiEntry {
  emoji: string;
  name: string;
  /** More words it can be found by */
  words?: string;
}

export const CURATED_EMOJIS: readonly EmojiEntry[] = [
  { emoji: "😀", name: "grinning" },
  { emoji: "😂", name: "joy" },
  { emoji: "🥹", name: "holding back tears" },
  { emoji: "😊", name: "blush" },
  { emoji: "😉", name: "wink" },
  { emoji: "😍", name: "heart eyes" },
  { emoji: "🤔", name: "thinking" },
  { emoji: "😮", name: "open mouth" },
  { emoji: "😢", name: "cry" },
  { emoji: "😭", name: "sob" },
  { emoji: "😎", name: "sunglasses" },
  { emoji: "🤩", name: "star struck" },
  { emoji: "🥳", name: "partying" },
  { emoji: "🤯", name: "mind blown" },
  { emoji: "😴", name: "sleeping" },
  { emoji: "😅", name: "sweat smile" },
  { emoji: "🙃", name: "upside down" },
  { emoji: "😇", name: "halo" },
  { emoji: "🤝", name: "handshake" },
  { emoji: "🙏", name: "pray thanks" },
  { emoji: "👍", name: "thumbsup like" },
  { emoji: "👎", name: "thumbsdown" },
  { emoji: "👏", name: "clap" },
  { emoji: "🙌", name: "raised hands" },
  { emoji: "👋", name: "wave hello" },
  { emoji: "💪", name: "muscle strong" },
  { emoji: "✌️", name: "peace victory" },
  { emoji: "🤞", name: "crossed fingers" },
  { emoji: "🫶", name: "heart hands" },
  { emoji: "👌", name: "ok hand" },
  { emoji: "🫡", name: "salute" },
  { emoji: "👀", name: "eyes looking" },
  { emoji: "❤️", name: "red heart love" },
  { emoji: "🧡", name: "orange heart" },
  { emoji: "💛", name: "yellow heart" },
  { emoji: "💚", name: "green heart" },
  { emoji: "💙", name: "blue heart" },
  { emoji: "💜", name: "purple heart" },
  { emoji: "🔥", name: "fire hot" },
  { emoji: "✨", name: "sparkles" },
  { emoji: "🎉", name: "tada party celebrate" },
  { emoji: "🚀", name: "rocket ship launch" },
  { emoji: "💯", name: "100" },
  { emoji: "✅", name: "check mark done" },
  { emoji: "❌", name: "cross mark cancel" },
  { emoji: "⚠️", name: "warning" },
  { emoji: "💡", name: "bulb idea" },
  { emoji: "📌", name: "pin" },
  { emoji: "🎯", name: "target bullseye" },
  { emoji: "🏆", name: "trophy win" },
  { emoji: "☕", name: "coffee" },
  { emoji: "🍕", name: "pizza" },
  { emoji: "🐛", name: "bug" },
  { emoji: "🛠️", name: "tools fix" },
  { emoji: "📝", name: "memo note" },
  { emoji: "📣", name: "megaphone announce" },
  { emoji: "🔒", name: "lock security" },
  { emoji: "⚡", name: "zap lightning fast" },
  { emoji: "🌟", name: "star" },
  { emoji: "📅", name: "calendar" },
];

interface EmojiGroup {
  name: string;
  emojis: EmojiEntry[];
}

const POPULAR = "Popular";
const MAX_RESULTS = 240;
const GROUP_ICONS: Record<string, string> = {
  [POPULAR]: "⭐",
  Smileys: "😀",
  People: "👋",
  Animals: "🐶",
  Food: "🍔",
  Travel: "✈️",
  Activities: "⚽",
  Objects: "💡",
  Symbols: "❤️",
  Flags: "🏁",
};

const withoutVariant = (emoji: string) => emoji.replace(/\uFE0F/g, "");

/**
 * Every emoji with its search words, loaded when a picker first opens.
 * The data is generated from unicode-emoji-json and emojilib (both MIT, (c) Mu-An Chiou).
 */
async function loadAllEmojis(): Promise<EmojiGroup[]> {
  const { default: data } = await import("../../assets/emoji-data.json");
  return data.map((group) => ({
    name: group.name,
    emojis: group.emojis.map((line) => {
      const [emoji = "", name = "", words = ""] = line.split("|");
      return { emoji, name, words };
    }),
  }));
}

/** Every typed word has to start a word of the emoji; a match in the name comes first. */
export function searchEmojis(entries: readonly EmojiEntry[], search: string): EmojiEntry[] {
  const typed = search.trim().toLowerCase();
  const terms = typed.split(/\s+/);
  const startsAWord = (text: string, term: string) => ` ${text}`.includes(` ${term}`);
  const inName: EmojiEntry[] = [];
  const inWords: EmojiEntry[] = [];
  for (const entry of entries) {
    if (entry.emoji === typed || terms.every((t) => startsAWord(entry.name, t))) inName.push(entry);
    else if (terms.every((t) => startsAWord(`${entry.name} ${entry.words ?? ""}`, t))) {
      inWords.push(entry);
    }
  }
  return [...inName, ...inWords].slice(0, MAX_RESULTS);
}

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose: () => void;
  align?: "left" | "right";
}

export function EmojiPicker({ onSelect, onClose, align = "right" }: EmojiPickerProps) {
  const [category, setCategory] = useState(POPULAR);
  const [search, setSearch] = useState("");
  const [focusedIndex, setFocusedIndex] = useState(0);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  // Close on a click anywhere else. The button that opened the picker toggles it by itself.
  useEffect(() => {
    const handlePointerDown = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (pickerRef.current?.contains(target) || target.closest("[data-emoji-toggle]")) return;
      onClose();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [onClose]);

  const [groups, setGroups] = useState<EmojiGroup[]>([]);
  useEffect(() => {
    let isOpen = true;
    // Without the full list the popular emojis still work
    loadAllEmojis()
      .then((loaded) => isOpen && setGroups(loaded))
      .catch(() => undefined);
    return () => {
      isOpen = false;
    };
  }, []);

  const searchable = useMemo(() => {
    const all = new Map(groups.flatMap((g) => g.emojis).map((e) => [withoutVariant(e.emoji), e]));
    const popular = CURATED_EMOJIS.map((entry) => {
      const key = withoutVariant(entry.emoji);
      const full = all.get(key);
      all.delete(key);
      return full ? { ...entry, words: `${full.name} ${full.words ?? ""}` } : entry;
    });
    return [...popular, ...all.values()];
  }, [groups]);

  const visibleEmojis = useMemo(() => {
    if (search.trim()) return searchEmojis(searchable, search);
    return groups.find((g) => g.name === category)?.emojis ?? CURATED_EMOJIS;
  }, [category, search, groups, searchable]);

  const cols = 8;

  const focusButtonAt = (index: number) => {
    setFocusedIndex(index);
    const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>("button[data-emoji-idx]");
    buttons?.[index]?.focus();
  };

  const handleGridKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (visibleEmojis.length === 0) return;

    if (e.key === "ArrowRight") {
      e.preventDefault();
      focusButtonAt((focusedIndex + 1) % visibleEmojis.length);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusButtonAt((focusedIndex - 1 + visibleEmojis.length) % visibleEmojis.length);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusButtonAt(Math.min(visibleEmojis.length - 1, focusedIndex + cols));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusButtonAt(Math.max(0, focusedIndex - cols));
    } else if (e.key === "Enter") {
      const target = visibleEmojis[focusedIndex];
      if (target) {
        e.preventDefault();
        onSelect(target.emoji);
      }
    }
  };

  return (
    <div
      ref={pickerRef}
      role="dialog"
      aria-label="Emoji picker"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
      className={`w-72 rounded-[var(--radius-card)] border border-[var(--border-hairline)] bg-surface shadow-lg p-2.5 z-30 ${
        align === "right" ? "right-0" : "left-0"
      }`}
    >
      <input
        type="search"
        aria-label="Search emoji"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setFocusedIndex(0);
        }}
        placeholder="Search: happy, cake, india..."
        className="w-full px-2.5 py-1.5 mb-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      />

      <div className="mb-2 flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5">
        {[POPULAR, ...groups.map((g) => g.name)].map((name) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={category === name && !search.trim()}
            title={name}
            onClick={() => {
              setCategory(name);
              setSearch("");
              setFocusedIndex(0);
              gridRef.current?.scrollTo?.({ top: 0 });
            }}
            className={`grid h-7 w-[26px] place-items-center rounded-md text-sm cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
              category === name && !search.trim()
                ? "bg-[var(--bg-active)]"
                : "opacity-60 hover:bg-[var(--bg-hover)] hover:opacity-100"
            }`}
          >
            {GROUP_ICONS[name] ?? name.slice(0, 1)}
          </button>
        ))}
      </div>

      <p className="mb-1 text-[11px] font-semibold text-[var(--text-muted)]">
        {search.trim() ? "Search results" : category}
      </p>

      <div
        ref={gridRef}
        role="grid"
        aria-label="Emoji options"
        onKeyDown={handleGridKeyDown}
        className="grid grid-cols-8 gap-1 h-48 content-start overflow-y-auto"
      >
        {visibleEmojis.length === 0 ? (
          <p className="col-span-8 text-center text-xs text-[var(--text-muted)] py-3">
            No matching emojis
          </p>
        ) : (
          visibleEmojis.map((item, idx) => (
            <button
              key={item.emoji}
              type="button"
              data-emoji-idx={idx}
              aria-label={`Emoji ${item.name} ${item.emoji}`}
              title={item.name}
              onClick={() => onSelect(item.emoji)}
              className={`h-7 w-7 flex items-center justify-center rounded-md text-base hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                idx === focusedIndex ? "bg-[var(--bg-hover)]" : ""
              }`}
            >
              {item.emoji}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
