import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/libs/supabase/server";
import ReportPage from "@/features/aso/reports/ReportPage";
import AppPagePreview from "@/features/aso/metadata/preview/AppPagePreview";
import Timeline from "@/features/aso/metadata/timeline";
import MetadataBenchmark from "@/features/aso/metadata/benchmark";
import { fetchStoreData, loadCategoryBenchmark } from "@/libs/store/load-benchmark";
import { daysSince } from "@/libs/store/benchmark-utils";
import { dismissedSuggestionsCookieName, parseDismissedSuggestionsCookie } from "@/features/aso/reports/dismissedSuggestions";
import { resolveActiveWorkspaceId } from "@/libs/workspace";
import type { App, Workspace } from "@/libs/contracts";

type PageProps = {
  searchParams: Promise<{
    bundleId?: string;
    storeId?: string;
    store?: string;
    name?: string;
    icon?: string;
    developer?: string;
    country?: string;
    page?: string; // "preview" | "timeline" | "benchmark" | "report" | undefined → preview
  }>;
};

export default async function Page({ searchParams }: PageProps) {
  const { bundleId, storeId, store, name, icon, country, page } = await searchParams;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  if (!bundleId || !store || !name) redirect("/dashboard");

  const { data: workspaces } = await supabase
    .from("workspaces")
    .select("*")
    .order("created_at", { ascending: true });

  const allWorkspaces = (workspaces ?? []) as Workspace[];
  // The workspace you're in (lastWorkspaceId cookie), not the oldest one, so
  // "already followed" checks the right workspace's apps.
  const activeWorkspaceId = resolveActiveWorkspaceId(
    allWorkspaces,
    undefined,
    (await cookies()).get("lastWorkspaceId")?.value
  );
  const activeWorkspace = allWorkspaces.find((w) => w.id === activeWorkspaceId);

  const { data: appsData } = activeWorkspace
    ? await supabase.from("apps").select("*").eq("workspace_id", activeWorkspace.id).order("created_at", { ascending: false })
    : { data: [] };

  const allApps = (appsData ?? []) as App[];

  const resolvedCountry = country ?? "US";
  const resolvedStoreId = storeId ?? bundleId;

  // Check if user already tracks this app — same bundle_id + store CAN be a
  // different listing per country (App Store/Play Store storefronts are
  // per-country), so a match must also agree on country. Otherwise e.g.
  // previewing a JP result for an app only tracked in US would silently
  // redirect to the US-tracked app instead of showing the JP listing.
  const tracked = allApps.find(a =>
    a.bundle_id === bundleId &&
    a.store === store &&
    (a.country ?? "US").toUpperCase() === resolvedCountry.toUpperCase()
  );
  if (tracked) redirect(`/dashboard/apps/${tracked.id}`);

  // Synthetic App — not in DB, no workspace
  const syntheticApp: App = {
    id: "__preview__",
    workspace_id: activeWorkspace?.id ?? "",
    name: name,
    store: store as "ios" | "android",
    bundle_id: bundleId,
    store_id: resolvedStoreId,
    icon_url: icon ? decodeURIComponent(icon) : null,
    country: resolvedCountry,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const storeData = await fetchStoreData(store, resolvedStoreId, bundleId, resolvedCountry);

  if (page === "preview") {
    return <AppPagePreview app={syntheticApp} allApps={allApps} storeData={storeData} />;
  }
  if (page === "timeline") {
    return <Timeline app={syntheticApp} allApps={allApps} />;
  }
  const benchmark = await loadCategoryBenchmark(store, resolvedStoreId, bundleId, resolvedCountry, storeData);
  if (page === "benchmark") {
    return (
      <MetadataBenchmark
        app={syntheticApp}
        storeData={storeData}
        benchmark={benchmark}
        daysSinceUpdate={daysSince(storeData?.lastUpdatedAt)}
      />
    );
  }
  const cookieStore = await cookies();
  const initialDismissedSuggestions = parseDismissedSuggestionsCookie(
    cookieStore.get(dismissedSuggestionsCookieName(bundleId, store))?.value
  );

  return (
    <ReportPage
      app={syntheticApp}
      allApps={allApps}
      storeData={storeData}
      benchmark={benchmark}
      initialDismissedSuggestions={initialDismissedSuggestions}
    />
  );
}
