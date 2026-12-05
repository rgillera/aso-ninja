import { NextResponse } from "next/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { getResendClient } from "@/libs/resend";
import { superAdminEmails } from "@/libs/admin/is-super-admin";
import type { DemandRow, SummaryRow } from "@/features/admin/workerCapacity";
import { findProblems, diffAlerts, type AlertRow, type WorkerRow } from "@/libs/jobs/worker-alerts";
import { workerAlertSubject, renderWorkerAlertHtml, renderWorkerAlertText } from "@/libs/email/worker-alert";

// Watches the store worker droplets (worker/) and emails the super admins
// when something needs a person: a worker stopped checking in, capacity is
// almost full / over (time to add a droplet), or yesterday's keyword queue
// didn't finish. Runs on Vercel, not on the workers, so it still fires when
// they're all down. Uses the same numbers as /admin/workers.
//
// worker_alerts keeps what's already been reported: a new problem emails at
// once, an ongoing one every REMIND_AFTER_MS, and its end emails once. A
// decommissioned droplet keeps alerting as offline until its
// worker_heartbeats row is deleted.
export const maxDuration = 60;

const FROM = "AppASO <hello@appaso.io>";
const FALLBACK_TO = "hello@appaso.io";
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createAdminClient();
  const now = Date.now();
  const today = new Date(now).toISOString().split("T")[0];

  const [workers, summary, demand, alerts] = await Promise.all([
    supabase.from("worker_heartbeats").select("worker_id, ip, last_seen_at, state"),
    supabase.rpc("store_jobs_summary", { p_days: 2 }),
    supabase.rpc("rank_refresh_demand"),
    supabase.from("worker_alerts").select("key, detail, first_seen_at, last_sent_at"),
  ]);
  for (const r of [workers, summary, demand, alerts]) {
    if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 });
  }

  const problems = findProblems((workers.data ?? []) as WorkerRow[], (summary.data ?? []) as SummaryRow[], (demand.data ?? []) as DemandRow[], today, now);
  const { opened, ongoing, resolved } = diffAlerts(problems, (alerts.data ?? []) as AlertRow[], now);
  const nowIso = new Date(now).toISOString();

  if (!opened.length && !ongoing.length && !resolved.length) {
    return NextResponse.json({ problems: problems.length, sent: false });
  }

  const recipients = superAdminEmails();
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://appaso.io";
  const digest = { opened, ongoing, resolved, adminUrl: `${siteUrl}/admin/workers` };
  const { error: sendError } = await getResendClient().emails.send({
    from: FROM,
    to: recipients.length ? recipients : [FALLBACK_TO],
    subject: workerAlertSubject(digest),
    html: renderWorkerAlertHtml(digest),
    text: renderWorkerAlertText(digest),
  });
  // State only moves on after a successful send, so a failed email is
  // retried on the next run instead of being marked as reported.
  if (sendError) return NextResponse.json({ error: sendError.message }, { status: 502 });

  if (opened.length || ongoing.length) {
    await supabase.from("worker_alerts").upsert(
      [
        ...opened.map((o) => ({ key: o.key, detail: o.detail, first_seen_at: nowIso, last_sent_at: nowIso })),
        ...ongoing.map((o) => ({ key: o.key, detail: problems.find((p) => p.key === o.key)!.detail, first_seen_at: o.since, last_sent_at: nowIso })),
      ],
      { onConflict: "key" }
    );
  }
  if (resolved.length) await supabase.from("worker_alerts").delete().in("key", resolved.map((r) => r.key));

  return NextResponse.json({ problems: problems.length, sent: true, opened: opened.length, ongoing: ongoing.length, resolved: resolved.length });
}
