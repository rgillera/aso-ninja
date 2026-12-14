"use client";

import { useState } from "react";
import { markOutreachAction } from "@/features/admin/actions";
import { freeAuditEmailBody, freeAuditEmailSubject, freeAuditFollowupBody } from "@/features/admin/freeAuditEmail";
import {
  OUTREACH_STATUSES,
  lastOutreachStep,
  outreachStatus,
  type OutreachProgress,
  type OutreachStatus,
  type OutreachStep,
} from "@/features/admin/outreach";
import type { AdminUserRow } from "@/features/admin/types";

// The free-audit emails in a user's details pane: copy the text, send it by
// hand, then mark it so the Users list knows who was contacted.

const COPY = {
  address: { label: "Address", text: (u: AdminUserRow) => u.email },
  subject: { label: "Subject", text: (u: AdminUserRow) => freeAuditEmailSubject(u.mainAppName) },
  email: { label: "Email", text: (u: AdminUserRow) => freeAuditEmailBody({ firstName: u.firstName, appName: u.mainAppName }) },
  followup: { label: "Follow-up", text: (u: AdminUserRow) => freeAuditFollowupBody({ firstName: u.firstName, appName: u.mainAppName }) },
};
type CopyPart = keyof typeof COPY;

// What each status still needs: the text to copy, then the steps to mark.
const AWAITING_REPLY: { copy: CopyPart[]; mark: { step: OutreachStep; label: string }[] } = {
  copy: ["address", "followup"],
  mark: [{ step: "followed_up", label: "Mark followed up" }, { step: "replied", label: "Mark replied" }],
};
const ACTIONS: Record<OutreachStatus, typeof AWAITING_REPLY> = {
  to_email: { copy: ["address", "subject", "email"], mark: [{ step: "emailed", label: "Mark emailed" }] },
  waiting: AWAITING_REPLY,
  followup_due: AWAITING_REPLY,
  followed_up: { copy: [], mark: [{ step: "replied", label: "Mark replied" }] },
  replied: { copy: [], mark: [] },
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function AuditEmails({ user, nowMs, onProgress }: {
  user: AdminUserRow;
  nowMs: number;
  onProgress: (progress: OutreachProgress) => void;
}) {
  const [copied, setCopied] = useState<CopyPart | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const progress = user.outreach;
  const status = outreachStatus(progress, nowMs);
  const { label, badge } = OUTREACH_STATUSES.find((s) => s.id === status)!;
  const undoStep = lastOutreachStep(progress);
  const dates = [
    progress.emailedAt && `Emailed ${formatDate(progress.emailedAt)}`,
    progress.followedUpAt && `Followed up ${formatDate(progress.followedUpAt)}`,
    progress.repliedAt && `Replied ${formatDate(progress.repliedAt)}`,
  ].filter(Boolean).join(" · ");

  async function copy(part: CopyPart) {
    setError(null);
    try {
      await navigator.clipboard.writeText(COPY[part].text(user));
      setCopied(part);
      setTimeout(() => setCopied((c) => (c === part ? null : c)), 1500);
    } catch {
      setError("Couldn't copy. Allow clipboard access in your browser and try again.");
    }
  }

  async function mark(step: OutreachStep, done: boolean) {
    setError(null);
    setSaving(true);
    try {
      const result = await markOutreachAction(user.id, step, done);
      if (result.ok) onProgress(result.progress);
      else setError(result.error);
    } catch {
      setError("Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const button = "whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-40";

  return (
    <section className="rounded-xl bg-[#141417] light:bg-white p-4">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-medium text-white light:text-gray-900">Free audit emails</h2>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${badge}`}>{label}</span>
      </div>
      <p className="mt-1 text-xs text-gray-500">{dates || `Written for ${user.mainAppName ?? "“your app” (no app added)"}`}</p>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {ACTIONS[status].copy.map((part) => (
          <button
            key={part}
            type="button"
            onClick={() => copy(part)}
            className={`${button} bg-white/[0.06] light:bg-black/[0.05] hover:bg-white/10 light:hover:bg-black/[0.08] ${copied === part ? "text-emerald-400 light:text-emerald-600" : "text-gray-300 light:text-gray-700"}`}
          >
            {copied === part ? "Copied" : `Copy ${COPY[part].label.toLowerCase()}`}
          </button>
        ))}
        {ACTIONS[status].mark.map((m) => (
          <button
            key={m.step}
            type="button"
            onClick={() => mark(m.step, true)}
            disabled={saving}
            className={`${button} bg-indigo-500/10 text-indigo-400 light:text-indigo-700 hover:bg-indigo-500/20`}
          >
            {m.label}
          </button>
        ))}
        {undoStep && (
          <button
            type="button"
            onClick={() => mark(undoStep, false)}
            disabled={saving}
            title="Undo the last step marked"
            className={`${button} text-gray-500 hover:bg-white/5 light:hover:bg-black/[0.04]`}
          >
            Undo
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-red-400 light:text-red-600">{error}</p>}
    </section>
  );
}
