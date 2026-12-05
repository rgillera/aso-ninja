import { createAdminClient } from "@/libs/supabase/admin";
import AdminWorkersPage, { type WorkerRow, type JobSummaryRow, type FailedJobRow, type KindSummaryRow } from "@/features/admin/AdminWorkersPage";
import type { DemandRow } from "@/features/admin/workerCapacity";

const SUMMARY_DAYS = 7;

export default async function Page() {
  const admin = createAdminClient();
  const today = new Date().toISOString().split("T")[0];

  const [workers, summary, failed, demand, kinds] = await Promise.all([
    admin.from("worker_heartbeats").select("worker_id, ip, version, started_at, last_seen_at, state").order("worker_id"),
    admin.rpc("store_jobs_summary", { p_days: SUMMARY_DAYS }),
    admin
      .from("store_jobs")
      .select("id, term, store, country, attempts, error, finished_at, locked_by")
      .eq("status", "failed")
      .eq("kind", "rank_refresh")
      .eq("run_date", today)
      .order("finished_at", { ascending: false })
      .limit(25),
    // Tracked keywords split into daily (Pro and above) and weekly (Free),
    // for the capacity check.
    admin.rpc("rank_refresh_demand"),
    // Market chart + contact jobs today. Optional: the page still loads (without
    // that section) if this function isn't deployed yet.
    admin.rpc("store_jobs_kind_summary"),
  ]);
  for (const r of [workers, summary, failed, demand]) {
    if (r.error) throw r.error;
  }

  return (
    <AdminWorkersPage
      workers={(workers.data ?? []) as WorkerRow[]}
      summary={(summary.data ?? []) as JobSummaryRow[]}
      failed={(failed.data ?? []) as FailedJobRow[]}
      demand={(demand.data ?? []) as DemandRow[]}
      kinds={kinds.error ? null : ((kinds.data ?? []) as KindSummaryRow[])}
      today={today}
      renderedAt={new Date().toISOString()}
    />
  );
}
