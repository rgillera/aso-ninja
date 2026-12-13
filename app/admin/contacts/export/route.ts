import { createRealUserClient } from "@/libs/supabase/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { isSuperAdminEmail } from "@/libs/admin/is-super-admin";
import { contactExportBatchRange, SMALL_APP_MAX_INSTALLS, type ContactExportSegment } from "@/features/admin/contactExportBatches";

// CSV export of Android developer contacts (market_app_contacts, filled by
// /api/cron/backfill-market-contacts) in batches (sizes in
// contactExportBatches.ts). Route handlers don't run under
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
async function exportAllBatch(batch: number) {
  const admin = createAdminClient();
  const { start, size } = contactExportBatchRange("all", batch);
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

  const logError = await logExport("all", batch, rows.length);
  if (logError) return new Response(logError, { status: 500 });

  const csv = toCsv(["Name", "Email"], rows.map((r) => [r.market_apps.name, r.email]));
  return csvResponse(csv, `android-developer-contacts-${start + 1}-${start + rows.length}.csv`);
}

// Batches over apps with SMALL_APP_MAX_INSTALLS or fewer, in the order
// their installs were checked. Developers who also have a 1M+ app are dropped
// after paging, so the file can have fewer rows than the batch's range; the
// log keeps the count before that, which is what the page compares against.
async function exportSmallBatch(batch: number) {
  const admin = createAdminClient();
  const { start, size } = contactExportBatchRange("small", batch);

  const rows: { name: string; email: string; installs: number; big_developer: boolean }[] = [];
  while (rows.length < size) {
    const limit = Math.min(1000, size - rows.length);
    const { data, error } = await admin.rpc("small_app_contacts", {
      p_max_installs: SMALL_APP_MAX_INSTALLS, p_offset: start + rows.length, p_limit: limit,
    });
    if (error) return new Response(error.message, { status: 500 });
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < limit) break;
  }
  if (rows.length === 0) return new Response("Batch is empty", { status: 404 });

  const logError = await logExport("small", batch, rows.length);
  if (logError) return new Response(logError, { status: 500 });

  const csv = toCsv(["Name", "Email", "Installs"], rows.filter((r) => !r.big_developer).map((r) => [r.name, r.email, r.installs]));
  return csvResponse(csv, `android-developer-contacts-under-1m-${start + 1}-${start + rows.length}.csv`);
}

async function logExport(segment: ContactExportSegment, batch: number, rowCount: number): Promise<string | null> {
  const { error } = await createAdminClient()
    .from("contact_export_batches")
    .upsert({ segment, batch, row_count: rowCount, exported_at: new Date().toISOString() }, { onConflict: "segment,batch" });
  return error?.message ?? null;
}

function csvResponse(csv: string, filename: string) {
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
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

  const params = new URL(req.url).searchParams;
  const batch = Number(params.get("batch"));
  if (!Number.isInteger(batch) || batch < 1) return new Response("Bad batch", { status: 400 });
  return params.get("segment") === "small" ? exportSmallBatch(batch) : exportAllBatch(batch);
}
