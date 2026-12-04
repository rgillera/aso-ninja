import { createAdminClient } from "@/libs/supabase/admin";
import { fetchAllRows } from "@/libs/supabase/fetch-all";
import AdminContactsPage from "@/features/admin/AdminContactsPage";
import type { ContactExportBatch } from "@/features/admin/contactExportBatches";

export default async function Page() {
  const admin = createAdminClient();

  const countAndroid = () => admin.from("market_apps").select("id", { count: "exact", head: true }).eq("store", "android");
  const [total, fetched, withEmail, genres, exports] = await Promise.all([
    countAndroid(),
    countAndroid().not("contact_fetched_at", "is", null),
    admin.from("market_app_contacts").select("market_app_id", { count: "exact", head: true }).not("email", "is", null),
    fetchAllRows<{ genre: string | null }>((from, to) =>
      admin.from("market_apps").select("genre").eq("store", "android").not("genre", "is", null).range(from, to)
    ),
    admin.from("contact_export_batches").select("batch, row_count, exported_at").order("batch"),
  ]);
  for (const r of [total, fetched, withEmail, genres, exports]) if (r.error) throw new Error(r.error.message);

  return (
    <AdminContactsPage
      totalApps={total.count ?? 0}
      fetchedApps={fetched.count ?? 0}
      withEmail={withEmail.count ?? 0}
      genres={[...new Set(genres.data.map((g) => g.genre!))].sort()}
      exports={(exports.data ?? []) as ContactExportBatch[]}
    />
  );
}
