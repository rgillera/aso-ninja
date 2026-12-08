import { createRealUserClient } from "@/libs/supabase/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { isSuperAdminEmail } from "@/libs/admin/is-super-admin";
import { contactExportBatchRange } from "@/features/admin/contactExportBatches";

// CSV export of Android developer contacts (market_app_contacts, filled by
// /api/cron/backfill-market-contacts) in batches: the first 5k apps, then 10k each. Route handlers don't run under
// app/admin/layout.tsx, so the super-admin check has to happen here too.

// Quote every cell, and neutralize leading =+-@ so a spreadsheet app
// doesn't run scraped store text as a formula.
function cell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

// Batch N covers the range from contactExportBatchRange, one row per app, in
// fetched_at order so new contacts land in later batches and a downloaded
// batch keeps its rows. Logged in contact_export_batches for the page's status.
async function exportBatch(batch: number) {
  const admin = createAdminClient();
  const { start, size } = contactExportBatchRange(batch);
  const end = start + size - 1;

  // PostgREST caps each response at 1000 rows, so page through the batch.
  const rows: { email: string; market_apps: { name: string } }[] = [];
  for (let from = start; from <= end; from += 1000) {
    const { data, error } = await admin
      .from("market_app_contacts")
      .select("email, market_apps!inner(name)")
      .not("email", "is", null)
      .order("fetched_at")
      .order("market_app_id")
      .range(from, Math.min(from + 999, end));
    if (error) return new Response(error.message, { status: 500 });
    rows.push(...((data ?? []) as unknown as typeof rows));
    if (!data || data.length < 1000) break;
  }
  if (rows.length === 0) return new Response("Batch is empty", { status: 404 });

  const { error: logError } = await admin
    .from("contact_export_batches")
    .upsert({ batch, row_count: rows.length, exported_at: new Date().toISOString() }, { onConflict: "batch" });
  if (logError) return new Response(logError.message, { status: 500 });

  const csv = toCsv(["Name", "Email"], rows.map((r) => [r.market_apps.name, r.email]));
  const from = start + 1;
  const to = start + rows.length;
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="android-developer-contacts-${from}-${to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(req: Request) {
  const supabase = await createRealUserClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !isSuperAdminEmail(user.email)) {
    return new Response("Not found", { status: 404 });
  }

  const batch = Number(new URL(req.url).searchParams.get("batch"));
  if (!Number.isInteger(batch) || batch < 1) return new Response("Bad batch", { status: 400 });
  return exportBatch(batch);
}
