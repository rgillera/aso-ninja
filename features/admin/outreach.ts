// Shared by the Audit Outreach page and its server action.

export type OutreachStep = "emailed" | "followed_up" | "replied";

export type OutreachProgress = {
  emailedAt: string | null;
  followedUpAt: string | null;
  repliedAt: string | null;
};

export type AdminOutreachRow = OutreachProgress & {
  userId: string;
  email: string;
  // First word of the signup name; null when missing.
  firstName: string | null;
  // Brand part of their main app's name; null when they have no app.
  appName: string | null;
  trialEndedAt: string;
  lastActiveAt: string | null;
  // For the details pane's activity numbers.
  createdAt: string;
  activeSeconds: number;
  visitCount: number;
  activeDays: number;
  subscriptionPageViews: number;
};

export type OutreachStatus = "to_email" | "waiting" | "followup_due" | "followed_up" | "replied";

// No reply this long after the first email = follow-up due.
export const FOLLOWUP_AFTER_DAYS = 4;

export function outreachStatus(p: OutreachProgress, nowMs: number): OutreachStatus {
  if (p.repliedAt) return "replied";
  if (p.followedUpAt) return "followed_up";
  if (!p.emailedAt) return "to_email";
  const dueMs = new Date(p.emailedAt).getTime() + FOLLOWUP_AFTER_DAYS * 24 * 60 * 60 * 1000;
  return nowMs >= dueMs ? "followup_due" : "waiting";
}

// The step Undo clears: the latest one marked.
export function lastOutreachStep(p: OutreachProgress): OutreachStep | null {
  if (p.repliedAt) return "replied";
  if (p.followedUpAt) return "followed_up";
  return p.emailedAt ? "emailed" : null;
}
