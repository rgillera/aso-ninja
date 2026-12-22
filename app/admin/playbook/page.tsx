import { createAdminClient } from "@/libs/supabase/admin";
import AdminPlaybookPage from "@/features/admin/AdminPlaybookPage";
import type { AdminPlaybookDownloadRow } from "@/features/admin/types";
import { fetchAllRows } from "@/libs/supabase/fetch-all";

// Emails collected by the homepage playbook form (features/playbook).
export default async function Page() {
  const { data, error } = await fetchAllRows<{ email: string; created_at: string; audit_email_sent_at: string | null }>(
    (from, to) =>
      createAdminClient()
        .from("playbook_downloads")
        .select("email, created_at, audit_email_sent_at")
        .order("created_at", { ascending: false })
        .range(from, to)
  );
  if (error) throw error;

  const rows: AdminPlaybookDownloadRow[] = data.map((r) => ({
    email: r.email,
    createdAt: r.created_at,
    auditEmailSentAt: r.audit_email_sent_at,
  }));

  return <AdminPlaybookPage rows={rows} />;
}
