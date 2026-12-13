import { createAdminClient } from "@/libs/supabase/admin";
import AdminContactsPage from "@/features/admin/AdminContactsPage";
import { SMALL_APP_MAX_INSTALLS, type ContactExportBatch } from "@/features/admin/contactExportBatches";

export default async function Page() {
  const admin = createAdminClient();

  const countAndroid = () => admin.from("market_apps").select("id", { count: "exact", head: true }).eq("store", "android");
  const [total, fetched, withEmail, installsChecked, small, exports] = await Promise.all([
    countAndroid(),
    countAndroid().not("contact_fetched_at", "is", null),
    admin.from("market_app_contacts").select("market_app_id", { count: "exact", head: true }).not("email", "is", null),
    countAndroid().not("installs_checked_at", "is", null),
    admin.from("market_apps").select("id, market_app_contacts!inner(email)", { count: "exact", head: true })
      .eq("store", "android").lte("installs", SMALL_APP_MAX_INSTALLS).not("market_app_contacts.email", "is", null),
    admin.from("contact_export_batches").select("segment, batch, row_count, exported_at").order("batch"),
  ]);
  for (const r of [total, fetched, withEmail, installsChecked, small, exports]) if (r.error) throw new Error(r.error.message);

  return (
    <AdminContactsPage
      totalApps={total.count ?? 0}
      fetchedApps={fetched.count ?? 0}
      withEmail={withEmail.count ?? 0}
      installsChecked={installsChecked.count ?? 0}
      smallApps={small.count ?? 0}
      exports={(exports.data ?? []) as ContactExportBatch[]}
    />
  );
}
