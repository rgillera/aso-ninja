import { createAdminClient } from "@/libs/supabase/admin";
import { fetchAllRows } from "@/libs/supabase/fetch-all";
import { isSuperAdminEmail } from "@/libs/admin/is-super-admin";
import { titleBrand } from "@/libs/admin/quick-audit";
import AdminOutreachPage from "@/features/admin/AdminOutreachPage";
import type { AdminOutreachRow } from "@/features/admin/outreach";

type ActivityRow = {
  user_id: string;
  active_seconds: number;
  last_active_at: string | null;
  subscription_page_views: number;
  visit_count: number;
  active_days: number;
};

type AppRow = { workspace_id: string; name: string; pinned_at: string | null; created_at: string };

// Which of a user's apps the email names: last pinned, then oldest. Same order
// reconcile_app_limits uses to pick the apps that stay active.
function compareMainApp(a: AppRow, b: AppRow): number {
  const pinned = (r: AppRow) => (r.pinned_at ? new Date(r.pinned_at).getTime() : 0);
  return pinned(b) - pinned(a) || new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
}

// First word of the signup name, capitalized: "joe" and "JOE" → "Joe". Mixed
// case stays as typed ("McKenna"), and so do two capitals, which are usually
// initials ("AJ").
function firstNameOf(fullName: unknown): string | null {
  const first = String(fullName ?? "").trim().split(/\s+/)[0];
  if (!first) return null;
  const allCaps = first.length > 2 && first === first.toUpperCase();
  return (allCaps ? first.toLowerCase() : first).replace(allCaps ? /(^|[-.'’])\p{Ll}/gu : /^\p{Ll}/u, (c) => c.toUpperCase());
}

async function listUsersById(admin: ReturnType<typeof createAdminClient>) {
  const perPage = 1000;
  const byId = new Map<string, { email: string | null; firstName: string | null; createdAt: string }>();
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    for (const u of data.users) {
      byId.set(u.id, {
        email: u.email ?? null,
        firstName: firstNameOf(u.user_metadata?.full_name),
        createdAt: u.created_at,
      });
    }
    if (data.users.length < perPage) return byId;
  }
}

// Everyone on Free whose Pro trial has ended, with how far their free-audit
// emails have got. Outside the component because it reads the clock.
async function loadOutreach(): Promise<{ rows: AdminOutreachRow[]; nowMs: number }> {
  const admin = createAdminClient();
  const nowMs = Date.now();

  const { data: freePlan, error: planErr } = await admin.from("plans").select("id").eq("slug", "free").single();
  if (planErr) throw planErr;

  const [users, trials, owners, apps, outreach, activity] = await Promise.all([
    listUsersById(admin),
    fetchAllRows<{ user_id: string; pro_trial_ends_at: string }>((from, to) =>
      admin.from("subscriptions").select("user_id, pro_trial_ends_at")
        .eq("plan_id", freePlan.id).in("status", ["active", "trialing"])
        .lte("pro_trial_ends_at", new Date(nowMs).toISOString())
        .order("pro_trial_ends_at", { ascending: false }).order("user_id").range(from, to)
    ),
    fetchAllRows<{ user_id: string; workspace_id: string }>((from, to) =>
      admin.from("workspace_members").select("user_id, workspace_id").eq("role", "owner")
        .order("workspace_id").order("user_id").range(from, to)
    ),
    fetchAllRows<AppRow>((from, to) =>
      admin.from("apps").select("workspace_id, name, pinned_at, created_at").order("id").range(from, to)
    ),
    fetchAllRows<{ user_id: string; emailed_at: string | null; followed_up_at: string | null; replied_at: string | null }>((from, to) =>
      admin.from("free_audit_outreach").select("user_id, emailed_at, followed_up_at, replied_at").order("user_id").range(from, to)
    ),
    fetchAllRows<ActivityRow>((from, to) =>
      admin.from("user_activity").select("user_id, active_seconds, last_active_at, subscription_page_views, visit_count, active_days").order("user_id").range(from, to)
    ),
  ]);
  for (const { error } of [trials, owners, apps, outreach, activity]) if (error) throw error;

  const ownerByWorkspace = new Map(owners.data.map((o) => [o.workspace_id, o.user_id]));
  const mainAppByUser = new Map<string, AppRow>();
  for (const app of apps.data) {
    const owner = ownerByWorkspace.get(app.workspace_id);
    if (!owner) continue;
    const current = mainAppByUser.get(owner);
    if (!current || compareMainApp(app, current) < 0) mainAppByUser.set(owner, app);
  }
  const outreachByUser = new Map(outreach.data.map((o) => [o.user_id, o]));
  const activityByUser = new Map(activity.data.map((a) => [a.user_id, a]));

  const rows = trials.data.flatMap((t): AdminOutreachRow[] => {
    const user = users.get(t.user_id);
    if (!user?.email || isSuperAdminEmail(user.email)) return [];
    const app = mainAppByUser.get(t.user_id);
    const usage = activityByUser.get(t.user_id);
    const sent = outreachByUser.get(t.user_id);
    return [{
      userId: t.user_id,
      email: user.email,
      firstName: user.firstName,
      appName: app ? titleBrand(app.name) || null : null,
      trialEndedAt: t.pro_trial_ends_at,
      lastActiveAt: usage?.last_active_at ?? null,
      createdAt: user.createdAt,
      activeSeconds: usage?.active_seconds ?? 0,
      visitCount: usage?.visit_count ?? 0,
      activeDays: usage?.active_days ?? 0,
      subscriptionPageViews: usage?.subscription_page_views ?? 0,
      emailedAt: sent?.emailed_at ?? null,
      followedUpAt: sent?.followed_up_at ?? null,
      repliedAt: sent?.replied_at ?? null,
    }];
  });
  return { rows, nowMs };
}

export default async function Page() {
  const { rows, nowMs } = await loadOutreach();
  return <AdminOutreachPage initialRows={rows} nowMs={nowMs} />;
}
