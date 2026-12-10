import { ALL_STOP_WORDS } from "@/libs/stopWords";

// Keyword candidates from listing text (title, subtitle, description): single
// words and two-word phrases, minus stop words, numbers, links and emails.
// Shared by the competitor keyword gap (libs/competitor-keywords.ts) and the
// Quick Audit (libs/admin/quick-audit.ts) so the same listing yields the same
// terms in both.

// Word-break segmentation via Intl.Segmenter (not whitespace-splitting) so
// scripts without space delimiters — Japanese, Chinese, Thai, etc — tokenize
// correctly, alongside plain whitespace-delimited scripts like English.
const segmenter = new Intl.Segmenter("und", { granularity: "word" });

// Words in order, with null wherever punctuation separates them, so a phrase
// never spans "Calorie Counter - MyNetDiary" into "counter mynetdiary". A
// hyphen inside a word ("low-carb") joins rather than separates.
const IN_WORD_HYPHEN = /(?<=[\p{L}\p{N}])[-\u2010\u2011](?=[\p{L}\p{N}])/gu;

function wordTokens(text: string): (string | null)[] {
  const tokens: (string | null)[] = [];
  for (const { segment, isWordLike } of segmenter.segment(text.toLowerCase().replace(IN_WORD_HYPHEN, " "))) {
    if (isWordLike) tokens.push(segment);
    else if (segment.trim()) tokens.push(null);
  }
  return tokens;
}

// Scripts written without spaces between words. A bigram there is the two
// segments run together ("写真" + "編集" → "写真編集"), which is how the
// keyword is typed and stored; a space would never match rank history.
export const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

// Links and emails in descriptions would otherwise tokenize into "https",
// "www", "com" and domain names.
const LINK_OR_EMAIL = /\bhttps?:\/\/\S+|\bwww\.\S+|\S+@\S+\.\S+/gi;
const NUMBER_ONLY = /^\p{N}+$/u;

// exclude: extra words that never make a keyword on their own, on top of
// the stop words (the Quick Audit's filler list: "app", "free", "game"...).
export type TermOptions = { exclude?: Set<string> };

function isKeywordWord(w: string, exclude?: Set<string>): boolean {
  return w.length >= 2 && !ALL_STOP_WORDS.has(w) && !NUMBER_ONLY.test(w) && !exclude?.has(w);
}

// Single words and two-word phrases separately: a phrase in a no-space script
// has no space in it, so it can't be told apart from a word afterwards.
export function extractTermParts(text: string, { exclude }: TermOptions = {}): { singles: string[]; bigrams: string[] } {
  const words = wordTokens(text.replace(LINK_OR_EMAIL, " "));
  const singles = [...new Set(words.filter((w): w is string => w != null && isKeywordWord(w, exclude)))];

  const bigrams: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < words.length - 1; i++) {
    const a = words[i], b = words[i + 1];
    if (a != null && b != null && isKeywordWord(a, exclude) && isKeywordWord(b, exclude)) {
      const pair = NO_SPACE_SCRIPT.test(a) && NO_SPACE_SCRIPT.test(b) ? a + b : `${a} ${b}`;
      if (!seen.has(pair)) { seen.add(pair); bigrams.push(pair); }
    }
  }

  return { singles, bigrams };
}

export function extractTerms(text: string, opts: TermOptions = {}): string[] {
  const { singles, bigrams } = extractTermParts(text, opts);
  return [...singles, ...bigrams];
}
