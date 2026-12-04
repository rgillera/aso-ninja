import { createRealUserClient } from "@/libs/supabase/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { isSuperAdminEmail } from "@/libs/admin/is-super-admin";
import { fetchAllRows } from "@/libs/supabase/fetch-all";
import { CONTACT_EXPORT_BATCH_SIZE } from "@/features/admin/contactExportBatches";

// CSV export of Android developer contacts (market_app_contacts, filled by
// /api/cron/backfill-market-contacts). Route handlers don't run under
// app/admin/layout.tsx, so the super-admin check has to happen here too.

type Row = {
  email: string;
  website: string | null;
  market_apps: {
    name: string;
    developer: string | null;
    store_id: string;
    genre: string | null;
    rating: number | null;
    rating_count: number | null;
    url: string | null;
    last_seen_at: string;
  };
};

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

// Batch N is apps (N-1)*BATCH_SIZE+1 .. N*BATCH_SIZE, one row per app, in
// fetched_at order so new contacts land in later batches and a downloaded
// batch keeps its rows. Logged in contact_export_batches for the page's status.
async function exportBatch(batch: number) {
  const admin = createAdminClient();
  const start = (batch - 1) * CONTACT_EXPORT_BATCH_SIZE;
  const end = start + CONTACT_EXPORT_BATCH_SIZE - 1;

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

  const { searchParams } = new URL(req.url);
  const batch = Number(searchParams.get("batch"));
  if (searchParams.has("batch")) {
    if (!Number.isInteger(batch) || batch < 1) return new Response("Bad batch", { status: 400 });
    return exportBatch(batch);
  }

  const genre = searchParams.get("genre") || null;
  const minRatings = Math.max(0, Number(searchParams.get("minRatings")) || 0);
  const perDeveloper = searchParams.get("group") !== "app";

  const admin = createAdminClient();
  const { data, error } = await fetchAllRows<Row>((from, to) => {
    let q = admin
      .from("market_app_contacts")
      .select("email, website, market_apps!inner(name, developer, store_id, genre, rating, rating_count, url, last_seen_at)")
      .not("email", "is", null)
      .order("email")
      .range(from, to);
    if (genre) q = q.eq("market_apps.genre", genre);
    if (minRatings > 0) q = q.gte("market_apps.rating_count", minRatings);
    return q as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>;
  });
  if (error) return new Response(error.message, { status: 500 });

  let csv: string;
  if (perDeveloper) {
    // One developer often has several charting apps under the same email.
    const byEmail = new Map<string, Row[]>();
    for (const r of data) {
      const key = r.email.toLowerCase();
      byEmail.set(key, [...(byEmail.get(key) ?? []), r]);
    }
    const rows = [...byEmail.values()].map((apps) => {
      apps.sort((a, b) => (b.market_apps.rating_count ?? 0) - (a.market_apps.rating_count ?? 0));
      const top = apps[0];
      return [
        top.email,
        top.market_apps.developer,
        top.website,
        apps.length,
        apps.map((a) => a.market_apps.name).join(" | "),
        top.market_apps.url,
        apps.reduce((sum, a) => sum + (a.market_apps.rating_count ?? 0), 0),
        [...new Set(apps.map((a) => a.market_apps.genre).filter(Boolean))].join(" | "),
      ];
    });
    csv = toCsv(["email", "developer", "website", "app_count", "apps", "top_app_url", "total_ratings", "genres"], rows);
  } else {
    const rows = data.map((r) => [
      r.email,
      r.market_apps.developer,
      r.website,
      r.market_apps.name,
      r.market_apps.store_id,
      r.market_apps.url,
      r.market_apps.genre,
      r.market_apps.rating,
      r.market_apps.rating_count,
      r.market_apps.last_seen_at,
    ]);
    csv = toCsv(["email", "developer", "website", "app", "package", "url", "genre", "rating", "rating_count", "last_seen_at"], rows);
  }

  const date = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="android-developer-contacts-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
