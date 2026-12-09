export const KEYWORD_LIST_COLORS = ["indigo", "red", "amber", "emerald", "sky", "violet", "pink", "gray"] as const;

export type KeywordListColor = (typeof KEYWORD_LIST_COLORS)[number];

export type KeywordList = {
  id: string;
  name: string;
  color: KeywordListColor;
  // Normalized terms (see normalizeTerm). Can include a term the app has since
  // stopped tracking for a moment; callers intersect with the tracked set.
  terms: string[];
};

// Dot classes per color. Literal strings so Tailwind keeps them.
export const LIST_DOT: Record<KeywordListColor, string> = {
  indigo: "bg-indigo-500",
  red: "bg-red-500",
  amber: "bg-amber-500",
  emerald: "bg-emerald-500",
  sky: "bg-sky-500",
  violet: "bg-violet-500",
  pink: "bg-pink-500",
  gray: "bg-gray-500",
};
