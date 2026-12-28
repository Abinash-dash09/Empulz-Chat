import { create } from "zustand";

const TRICOLOUR = ["#ff9933", "#ffffff", "#19a63a", "#4f7cff"];
const GOLD = ["#ffd54a", "#ffb300", "#fff3c4", "#ff7043"];
const PARTY = ["#ffd54a", "#ff5fa2", "#7c5cff", "#36c5f0", "#5ee08a", "#ff7043"];

const HAPPY = String.raw`\b(?:happy|merry|blessed|shubh|subh)\s+(?:[\w']+\s+){0,2}?`;

/** Greetings only: "happy new year", not "the new year plan". The first match wins. */
const OCCASIONS: ReadonlyArray<{ pattern: RegExp; colors: string[] }> = [
  {
    pattern: new RegExp(
      String.raw`${HAPPY}(?:republic|independence|gantantra|swatantrata)\s+(?:day|diwas)\b|\b(?:gantantra|swatantrata)\s+diwas\b|\bjai\s+hind\b|गणतंत्र दिवस|स्वतंत्रता दिवस|जय हिंद|जय हिन्द`,
      "i",
    ),
    colors: TRICOLOUR,
  },
  {
    pattern: new RegExp(
      String.raw`${HAPPY}(?:diwali|deepavali|deepawali|dhanteras)\b|शुभ दीपावली`,
      "i",
    ),
    colors: GOLD,
  },
  {
    pattern: new RegExp(String.raw`${HAPPY}(?:christmas|xmas)\b`, "i"),
    colors: ["#ff4d4d", "#2ecc71", "#ffffff", "#ffd54a"],
  },
  {
    pattern: /\beid\s+mubarak\b|ईद मुबारक/i,
    colors: ["#2ecc71", "#ffd54a", "#ffffff", "#7be0b0"],
  },
  {
    pattern: new RegExp(
      String.raw`${HAPPY}(?:new\s+year|newyear|holidays|birthday|bday|anniversary|holi|navratri|dussehra|durga\s+puja|rath\s+yatra|ganesh\s+chaturthi|janmashtami|raksha\s+bandhan|rakhi|onam|pongal|lohri|makar\s+sankranti|baisakhi|[\w']+\s+day)\b|\bhappy\s+(?!(?:mon|tues|wednes|thurs|fri|satur|sun|to|every)?day\b)[\w']+day\b|\bhny\b|\bnaya\s+saal\s+mubarak\b|\bcongrat(?:s|ulations)\b|नव वर्ष|नया साल मुबारक|जन्मदिन मुबारक|बधाई`,
      "i",
    ),
    colors: PARTY,
  },
];

/** Colours of the fireworks for a greeting, or null for any other message. */
export function celebrationColors(body: string | null | undefined): string[] | null {
  if (!body) return null;
  return OCCASIONS.find((o) => o.pattern.test(body))?.colors ?? null;
}

interface CelebrationState {
  colors: string[] | null;
  /** Starts the fireworks when the message is a greeting; running ones are left alone. */
  celebrate: (body: string | null | undefined) => void;
  stop: () => void;
}

export const useCelebrationStore = create<CelebrationState>((set, get) => ({
  colors: null,
  celebrate: (body) => {
    const colors = celebrationColors(body);
    if (colors && !get().colors) set({ colors });
  },
  stop: () => set({ colors: null }),
}));
