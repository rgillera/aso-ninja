import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient, getImpersonation } from "@/libs/supabase/server";
import { ImpersonationBanner } from "@/features/admin/ImpersonationBanner";
import { MixpanelIdentify } from "@/components/MixpanelIdentify";
import { ActivityHeartbeat } from "@/features/activity/ActivityHeartbeat";
import { resolveActiveWorkspaceId } from "@/libs/workspace";
import { DashboardShell } from "@/features/dashboard/DashboardShell";
import { parseSidebarSections } from "@/features/dashboard/sidebarSections";
import { getWorkspacePlanState } from "@/features/subscription/actions";
import { onboardedCookieName } from "@/features/onboarding/onboarding-checklist";
import type { Theme } from "@/features/dashboard/ThemeContext";
import type { App, PlanSlug, Workspace, WorkspaceAccess, WorkspaceRole } from "@/libs/contracts";

// Signed-in app; keep it out of search results.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const impersonation = await getImpersonation();
  const cookieStore = await cookies();
  const lastAppId = cookieStore.get("lastAppId")?.value;
  // cookies().get().value is already url-decoded by Next's cookie parser —
  // this is the plain "?bundleId=...&name=...&..." search string, not the
  // encodeURIComponent-wrapped form it was written as.
  const lastPreview = cookieStore.get("lastPreview")?.value;
  const lastWorkspaceId = cookieStore.get("lastWorkspaceId")?.value;
  const initialTheme: Theme = cookieStore.get("theme")?.value === "dark" ? "dark" : "light";
  const initialSidebarCollapsed = cookieStore.get("sidebarCollapsed")?.value === "1";
  const initialSidebarSections = parseSidebarSections(cookieStore.get("sidebarSections")?.value);

  const [{ data: workspaces }, { data: apps }, { data: memberships }] = await Promise.all([
    supabase.from("workspaces").select("*").order("created_at", { ascending: true }),
    supabase.from("apps").select("*").order("created_at", { ascending: false }),
    supabase.from("workspace_members").select("workspace_id, access, role").eq("user_id", user.id),
  ]);

  const accessByWorkspace = Object.fromEntries(
    (memberships ?? []).map((m) => [m.workspace_id, m.access as WorkspaceAccess[]])
  );
  // Only owners can manage a workspace's plan — DashboardSidebar's footer
  // "Manage Plan" link gates on this per active workspace.
  const roleByWorkspace = Object.fromEntries(
    (memberships ?? []).map((m) => [m.workspace_id, m.role as WorkspaceRole])
  );

  // Best-guess active workspace for the initial paint, to avoid a
  // free->real-plan flicker on first load. Layouts don't receive
  // searchParams, so this can't see an explicit ?ws= switch — DashboardShell
  // reconciles that client-side once it mounts.
  const initialWorkspaceId = resolveActiveWorkspaceId(workspaces ?? [], undefined, lastWorkspaceId);
  const initialPlanState = initialWorkspaceId
    ? await getWorkspacePlanState(initialWorkspaceId)
    : undefined;
  const initialPlanSlug: PlanSlug =
    initialPlanState && !("error" in initialPlanState) ? initialPlanState.plan.slug : "free";
  const initialCompetitorLimit: number | null =
    initialPlanState && !("error" in initialPlanState) ? initialPlanState.plan.competitor_limit : 1;
  const initialWorkspaceLimit: number | null =
    initialPlanState && !("error" in initialPlanState) ? initialPlanState.plan.workspace_limit : 1;
  const initialTrialEndsAt: string | null =
    initialPlanState && !("error" in initialPlanState) ? initialPlanState.trialEndsAt : null;
  const initialCanStartTrial =
    initialPlanState && !("error" in initialPlanState) ? initialPlanState.canStartTrial : false;

  // A brand-new workspace (no apps, never onboarded) opens straight into the
  // first-run wizard. Decided here so the server HTML already covers the
  // page; deciding it client-side flashed the dashboard home first.
  const initialShowOnboarding = !!initialWorkspaceId
    && !(apps ?? []).some((a) => a.workspace_id === initialWorkspaceId)
    && !cookieStore.get(onboardedCookieName(initialWorkspaceId));

  return (
    <>
      {!impersonation && <MixpanelIdentify userId={user.id} email={user.email} />}
      {!impersonation && <ActivityHeartbeat />}
      {/*
        No <Suspense> around the shell: the dashboard renders per request
        (cookies), so DashboardShell's useSearchParams works without one, and
        a boundary here made every page's redirect() stream as a client-side
        redirect (200 + meta refresh) instead of a real 307, which tripped
        "Rendered more hooks than during the previous render" in Next's router.
      */}
      <DashboardShell
        workspaces={(workspaces ?? []) as Workspace[]}
        allApps={(apps ?? []) as App[]}
        lastAppId={lastAppId}
        lastPreview={lastPreview}
        lastWorkspaceId={lastWorkspaceId}
        accessByWorkspace={accessByWorkspace}
        roleByWorkspace={roleByWorkspace}
        initialWorkspaceId={initialWorkspaceId}
        initialPlanSlug={initialPlanSlug}
        initialWorkspaceLimit={initialWorkspaceLimit}
        initialCompetitorLimit={initialCompetitorLimit}
        initialTrialEndsAt={initialTrialEndsAt}
        initialCanStartTrial={initialCanStartTrial}
        initialShowOnboarding={initialShowOnboarding}
        initialTheme={initialTheme}
        initialSidebarCollapsed={initialSidebarCollapsed}
        initialSidebarSections={initialSidebarSections}
      >
        {children}
      </DashboardShell>
      {impersonation && <ImpersonationBanner email={impersonation.targetEmail} expiresAt={impersonation.expiresAt} />}
    </>
  );
}
