// How far the free-audit emails to a user have got. Shared by the admin Users
// page, its details pane (AuditEmails) and the server action.

export type OutreachStep = "emailed" | "followed_up" | "replied";

export type OutreachProgress = {
  emailedAt: string | null;
  followedUpAt: string | null;
  repliedAt: string | null;
};

export type OutreachStatus = "to_email" | "waiting" | "followup_due" | "followed_up" | "replied";

export const OUTREACH_STATUSES: { id: OutreachStatus; label: string; badge: string }[] = [
  { id: "to_email", label: "To email", badge: "bg-white/[0.06] light:bg-black/[0.05] text-gray-400 light:text-gray-600" },
  { id: "followup_due", label: "Follow-up due", badge: "bg-amber-500/10 text-amber-400 light:text-amber-700" },
  { id: "waiting", label: "Waiting", badge: "bg-sky-500/10 text-sky-400 light:text-sky-700" },
  { id: "followed_up", label: "Followed up", badge: "bg-indigo-500/10 text-indigo-400 light:text-indigo-700" },
  { id: "replied", label: "Replied", badge: "bg-emerald-500/10 text-emerald-400 light:text-emerald-700" },
];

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
