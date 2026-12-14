import { createAdminClient } from "@/libs/supabase/admin";
import AdminUsersPage from "@/features/admin/AdminUsersPage";
import type { AdminUserRow } from "@/features/admin/types";
import { isSuperAdminEmail } from "@/libs/admin/is-super-admin";
import { fetchAllRows } from "@/libs/supabase/fetch-all";
import { shortPlanName } from "@/features/admin/types";
import { titleBrand } from "@/libs/admin/quick-audit";

// First word of the signup name, capitalized: "joe" and "JOE" → "Joe". Mixed
// case stays as typed ("McKenna"), and so do two capitals, which are usually
// initials ("AJ").
function firstNameOf(fullName: unknown): string | null {
  const first = String(fullName ?? "").trim().split(/\s+/)[0];
  if (!first) return null;
  const allCaps = first.length > 2 && first === first.toUpperCase();
  return (allCaps ? first.toLowerCase() : first).replace(allCaps ? /(^|[-.'’])\p{Ll}/gu : /^\p{Ll}/u, (c) => c.toUpperCase());
}

type AuthUserSummary = {
  id: string;
  email: string;
  firstName: string | null;
  createdAt: string;
  lastSignInAt: string | null;
};

// auth.admin.listUsers() is paginated — walk every page rather than
// assuming the user base fits in one response.
async function listAllAuthUsers(admin: ReturnType<typeof createAdminClient>): Promise<AuthUserSummary[]> {
  const perPage = 1000;
  const all: AuthUserSummary[] = [];
  let page = 1;

  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;

    for (const u of data.users) {
      all.push({
        id: u.id,
        email: u.email ?? "(no email)",
        firstName: firstNameOf(u.user_metadata?.full_name),
        createdAt: u.created_at,
        lastSignInAt: u.last_sign_in_at ?? null,
      });
    }

    if (data.users.length < perPage) break;
    page += 1;
  }

  return all;
}

// PostgREST caps any single response at `max_rows` (1000 — see
// supabase/config.toml), silently truncating rather than erroring. `apps`
// stays well under that, but `keywords` passed it as usage grew, which
// quietly zeroed out the Keywords column for whichever workspaces didn't
// make it into the first 1000 rows returned — no error, just a partial
// result. Page through with `.range()` (mirrors listAllAuthUsers above)
// so this can never silently truncate again as either table keeps growing.
async function fetchAllWorkspaceIds(
  admin: ReturnType<typeof createAdminClient>,
  table: "keywords",
  workspaceIds: string[]
): Promise<string[]> {
  if (workspaceIds.length === 0) return [];

  const pageSize = 1000;
  const all: string[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await admin
      .from(table)
      .select("workspace_id")
      .in("workspace_id", workspaceIds)
      .range(from, from + pageSize - 1);
    if (error) throw error;

    for (const row of data ?? []) all.push(row.workspace_id);

    if (!data || data.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

type AppRow = { workspace_id: string; name: string; pinned_at: string | null; created_at: string };

// Which of a user's apps the free-audit email names: last pinned, then oldest.
// Same order reconcile_app_limits uses to pick the apps that stay active.
function compareMainApp(a: AppRow, b: AppRow): number {
  const pinned = (r: AppRow) => (r.pinned_at ? new Date(r.pinned_at).getTime() : 0);
  return pinned(b) - pinned(a) || new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
}

type PlanBadge = { slug: string; name: string; proTrialEndsAt: string | null; proTrialEnded: boolean };

// Each user's active/trialing plan for the badges. A signup Pro trial only
// counts while they're still on free and it hasn't ended (mirrors
// get_effective_plan). Outside the component: it reads the clock, and this
// page is rendered per request anyway.
function activePlansByUser(
  subscriptions: { user_id: string; plan_id: string; pro_trial_ends_at: string | null }[],
  planById: Map<string, { slug: string; name: string }>,
): Map<string, PlanBadge> {
  const nowMs = Date.now();
  const byUser = new Map<string, PlanBadge>();
  for (const s of subscriptions) {
    const plan = planById.get(s.plan_id);
    if (!plan) continue;
    const onTrial = plan.slug === "free" && !!s.pro_trial_ends_at && new Date(s.pro_trial_ends_at).getTime() > nowMs;
    byUser.set(s.user_id, {
      slug: plan.slug,
      name: onTrial ? "Pro trial" : plan.name,
      proTrialEndsAt: onTrial ? s.pro_trial_ends_at : null,
      proTrialEnded: plan.slug === "free" && !!s.pro_trial_ends_at && !onTrial,
    });
  }
  return byUser;
}

// Outside the component: it reads the clock (see activePlansByUser).
const requestTime = () => Date.now();

export default async function Page() {
  const admin = createAdminClient();

  const [authUsers, { data: owners, error: ownersErr }] = await Promise.all([
    listAllAuthUsers(admin),
    admin.from("workspace_members").select("user_id, workspace_id").eq("role", "owner"),
  ]);
  if (ownersErr) throw ownersErr;

  // Apps/keywords are workspace-scoped; roll them up per user via the
  // workspace(s) they own (mirrors get_workspace_usage's ownership model).
  const ownedWorkspacesByUser = new Map<string, string[]>();
  for (const row of owners ?? []) {
    const list = ownedWorkspacesByUser.get(row.user_id) ?? [];
    list.push(row.workspace_id);
    ownedWorkspacesByUser.set(row.user_id, list);
  }
  const ownedWorkspaceIds = [...new Set((owners ?? []).map((row) => row.workspace_id))];

  // Apps/keywords scoped to owned workspaces and paginated (see
  // fetchAllWorkspaceIds) rather than a bare `select("workspace_id")`,
  // which silently truncated at PostgREST's 1000-row cap once `keywords`
  // grew past it.
  const [
    { data: apps, error: appsErr },
    keywordWorkspaceIds,
    { data: subscriptions, error: subsErr },
    { data: plans, error: plansErr },
    { data: activity, error: activityErr },
    { data: outreach, error: outreachErr },
  ] = await Promise.all([
    fetchAllRows<AppRow>((from, to) =>
      admin
        .from("apps")
        .select("workspace_id, name, pinned_at, created_at")
        .in("workspace_id", ownedWorkspaceIds)
        .order("id")
        .range(from, to)
    ),
    fetchAllWorkspaceIds(admin, "keywords", ownedWorkspaceIds),
    admin.from("subscriptions").select("user_id, plan_id, status, pro_trial_ends_at").in("status", ["active", "trialing"]),
    admin.from("plans").select("id, slug, name"),
    fetchAllRows<{
      user_id: string;
      active_seconds: number;
      last_active_at: string;
      subscription_page_views: number;
      visit_count: number;
      active_days: number;
    }>((from, to) =>
      admin
        .from("user_activity")
        .select("user_id, active_seconds, last_active_at, subscription_page_views, visit_count, active_days")
        .range(from, to)
    ),
    fetchAllRows<{ user_id: string; emailed_at: string | null; followed_up_at: string | null; replied_at: string | null }>((from, to) =>
      admin.from("free_audit_outreach").select("user_id, emailed_at, followed_up_at, replied_at").order("user_id").range(from, to)
    ),
  ]);
  if (appsErr) throw appsErr;
  if (subsErr) throw subsErr;
  if (plansErr) throw plansErr;
  if (activityErr) throw activityErr;
  if (outreachErr) throw outreachErr;

  const outreachByUser = new Map(outreach.map((o) => [o.user_id, o]));
  const activityByUser = new Map(activity.map((a) => [a.user_id, a]));

  const appsByWorkspace = new Map<string, AppRow[]>();
  for (const app of apps) {
    const list = appsByWorkspace.get(app.workspace_id) ?? [];
    list.push(app);
    appsByWorkspace.set(app.workspace_id, list);
  }

  const keywordCountByWorkspace = new Map<string, number>();
  for (const workspaceId of keywordWorkspaceIds) {
    keywordCountByWorkspace.set(workspaceId, (keywordCountByWorkspace.get(workspaceId) ?? 0) + 1);
  }

  // plans.name carries a " Plan" suffix ("Free Plan") meant for pricing copy;
  // the admin badges just need the tier.
  const planById = new Map((plans ?? []).map((p) => [p.id, { ...p, name: shortPlanName(p.name) }]));
  const freePlan = [...planById.values()].find((p) => p.slug === "free");

  // No active/trialing subscription row falls back to the free plan —
  // matches get_effective_plan's fallback in the DB.
  const activePlanByUser = activePlansByUser(subscriptions ?? [], planById);

  const rows: AdminUserRow[] = authUsers.map((u) => {
    const workspaceIds = ownedWorkspacesByUser.get(u.id) ?? [];
    const ownedApps = workspaceIds.flatMap((id) => appsByWorkspace.get(id) ?? []).sort(compareMainApp);
    const keywordCount = workspaceIds.reduce((sum, id) => sum + (keywordCountByWorkspace.get(id) ?? 0), 0);
    const plan = activePlanByUser.get(u.id) ?? {
      slug: freePlan?.slug ?? "free",
      name: freePlan?.name ?? "Free",
      proTrialEndsAt: null,
      proTrialEnded: false,
    };

    const usage = activityByUser.get(u.id);
    const sent = outreachByUser.get(u.id);

    return {
      id: u.id,
      email: u.email,
      createdAt: u.createdAt,
      lastSignInAt: u.lastSignInAt,
      activeSeconds: usage?.active_seconds ?? 0,
      lastActiveAt: usage?.last_active_at ?? null,
      subscriptionPageViews: usage?.subscription_page_views ?? 0,
      visitCount: usage?.visit_count ?? 0,
      activeDays: usage?.active_days ?? 0,
      isSuperAdmin: isSuperAdminEmail(u.email),
      workspaceCount: workspaceIds.length,
      appCount: ownedApps.length,
      keywordCount,
      planSlug: plan.slug,
      planName: plan.name,
      proTrialEndsAt: plan.proTrialEndsAt,
      proTrialEnded: plan.proTrialEnded,
      outreach: { emailedAt: sent?.emailed_at ?? null, followedUpAt: sent?.followed_up_at ?? null, repliedAt: sent?.replied_at ?? null },
      firstName: u.firstName,
      mainAppName: ownedApps[0] ? titleBrand(ownedApps[0].name) || null : null,
    };
  });

  // Most recently active first, matching AdminUsersPage's default sort.
  const activeMs = (r: AdminUserRow) => (r.lastActiveAt ? new Date(r.lastActiveAt).getTime() : 0);
  rows.sort((a, b) => activeMs(b) - activeMs(a));

  return <AdminUsersPage initialUsers={rows} nowMs={requestTime()} />;
}
