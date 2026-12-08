import type { KeywordSignals } from "@/libs/keyword-beatable";

export type Keyword = {
  keyword: string;
  volume: number;
  diff: number;
  chance: number;
  opportunity?: number | null;
  rank: number | null;
  starred: boolean;
  loading?: boolean;
  results?: number | null;
  relevancy?: number | null;
  aiDown?: boolean;
  frozen?: boolean;
  // One day's real total app downloads (from a connected App Store Connect /
  // Play Console account) apportioned across tracked keywords by volume + rank.
  // null when this keyword isn't ranked (no share of downloads attributed);
  // undefined when the app isn't connected or hasn't synced yet — see
  // DownloadsConnection in KeywordTable.tsx for which state applies.
  estimatedDownloads?: number | null;
  // Beatable spots (libs/keyword-beatable.ts). Pro and up; null
  // until the term's first check with signals, undefined while loading.
  signals?: KeywordSignals | null;
  // The server is still filling in this keyword's signals (first load after
  // signals existed); the cell shows a loading clock until they arrive.
  signalsPending?: boolean;
};

// bundleHasCredential: true when this app's bundle already has App Store
// Connect / Play Console credentials connected under another country, even
// though `connected` is false for this one. Distinguishes "just follow this
// app, it'll auto-connect" from "needs credentials entered from scratch" —
// see app/api/keywords/list/route.ts. asOf: the YYYY-MM-DD day the
// per-keyword estimates are split from (estimates are per day, not totals).
// syncError: the connection exists but its last sync failed (last_error).
export type DownloadsConnection = { connected: boolean; pending: boolean; bundleHasCredential?: boolean; syncError?: string | null; asOf?: string | null };

export type RankPill = typeof import("./constants").RANK_PILLS[number];
