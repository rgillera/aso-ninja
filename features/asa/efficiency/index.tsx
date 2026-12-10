"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AdjustmentsHorizontalIcon, ExclamationTriangleIcon, ArrowPathIcon,
  InformationCircleIcon, MagnifyingGlassIcon, DevicePhoneMobileIcon, BanknotesIcon,
} from "@heroicons/react/24/outline";
import { AppHeader } from "@/features/aso/AppHeader";
import { useActiveApp, useActiveAppResolving, ActiveAppLoading } from "@/features/dashboard/ActiveAppContext";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { useWorkspaceId } from "@/features/dashboard/WorkspaceContext";
import { FeatureLocked } from "@/features/subscription/FeatureLocked";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { EfficiencyTable } from "./EfficiencyTable";
import { tagEfficiency } from "./types";
import type { AsaConnectionStatus, AsaKeywordRow } from "@/libs/asa-connections/types";
import { useLatestRequest } from "@/features/dashboard/useLatestRequest";

function NoAppSelected() {
  const resolving = useActiveAppResolving();
  if (resolving) return <ActiveAppLoading />;
  return (
    <div className="h-full flex items-center justify-center bg-[#0e0e10] light:bg-[#f7f7f8]">
      <div className="text-center">
        <MagnifyingGlassIcon className="size-10 text-gray-700 light:text-gray-300 mx-auto mb-4" />
        <p className="text-sm font-medium text-gray-400 light:text-gray-600">No apps yet</p>
        <p className="mt-1 text-sm text-gray-600 light:text-gray-400">Use the search bar above to find an app.</p>
      </div>
    </div>
  );
}

function StatCard({ label, value, tone }: { label: string; value: string; tone: "amber" | "emerald" }) {
  const color = tone === "amber" ? "text-amber-400 light:text-amber-700" : "text-emerald-400 light:text-emerald-700";
  return (
    <div className="flex-1 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm px-5 py-4">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-600 light:text-gray-400">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
    </div>
  );
}

export default function EfficiencyPage() {
  const activeApp = useActiveApp();
  const planSlug = usePlanSlug();
  const workspaceId = useWorkspaceId();
  const locked = !isPlanAtLeast(planSlug, "pro");

  const [connection, setConnection] = useState<AsaConnectionStatus | null>(null);
  const [connLoading, setConnLoading] = useState(true);

  const [keywords, setKeywords] = useState<AsaKeywordRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only the latest call's response is applied (see useLatestRequest).
  const nextConnRequest = useLatestRequest();
  const loadConnection = useCallback(() => {
    const isLatest = nextConnRequest();
    if (!workspaceId) return;
    return fetch(`/api/asa/connect?workspaceId=${workspaceId}`)
      .then((r) => r.json())
      .then((data: AsaConnectionStatus) => { if (isLatest()) setConnection(data); })
      .catch(() => { if (isLatest()) setConnection({ connected: false }); })
      .finally(() => { if (isLatest()) setConnLoading(false); });
  }, [workspaceId, nextConnRequest]);

  useEffect(() => { loadConnection(); }, [loadConnection]);

  // Plain values, so the callback's deps match exactly what it reads.
  const appId = activeApp?.id;
  const appStore = activeApp?.store;
  const connected = connection?.connected;
  const nextKwRequest = useLatestRequest();
  const loadKeywords = useCallback(() => {
    const isLatest = nextKwRequest();
    if (!appId || appStore !== "ios" || !connected) { setLoading(false); return; }
    setLoading(true);
    setError(null);
    fetch(`/api/asa/keywords?appId=${appId}`)
      .then((r) => r.json())
      .then((data: { keywords?: AsaKeywordRow[]; error?: string }) => {
        if (!isLatest()) return;
        if (data.error) { setError(data.error); return; }
        setKeywords(data.keywords ?? []);
      })
      .catch(() => { if (isLatest()) setError("Couldn't reach the server."); })
      .finally(() => { if (isLatest()) setLoading(false); });
  }, [appId, appStore, connected, nextKwRequest]);

  useEffect(() => { loadKeywords(); }, [loadKeywords]);

  // No new fetch — same AsaKeywordRow data Active Bids pulls, just tagged
  // with a per-keyword CPI and a Pause/Scale/Monitor read on it.
  const tagged = useMemo(() => tagEfficiency(keywords), [keywords]);
  const pauseCount = useMemo(() => tagged.filter((r) => r.efficiency === "Pause candidate").length, [tagged]);
  const scaleCount = useMemo(() => tagged.filter((r) => r.efficiency === "Scale candidate").length, [tagged]);

  if (locked) {
    return (
      <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
        <AppHeader app={activeApp ?? null} title="Efficiency" />
        <FeatureLocked
          minPlan="pro"
          icon={AdjustmentsHorizontalIcon}
          title="Search Ads is a Pro feature"
          description="Upgrade to Pro or above to see cost-per-install and pause/scale calls for every keyword you bid on."
          benefits={[
            "Cost per install for every actively bid keyword",
            "Flags keywords spending with zero installs — pause candidates",
            "Flags keywords converting well below your average CPI — scale candidates",
          ]}
        />
      </div>
    );
  }

  if (!activeApp) return <NoAppSelected />;

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
      <AppHeader app={activeApp} title="Efficiency" />
      <div className="flex items-center gap-1.5 px-6 pt-3 text-xs text-gray-500">
        <InformationCircleIcon className="size-3.5 text-gray-600 light:text-gray-400 shrink-0" />
        Cost per install and Pause/Scale calls, computed from your last 30 days of Apple Search Ads spend.
      </div>

      <div className="flex-1 overflow-y-auto">
        {activeApp.store !== "ios" ? (
          <div className="mx-6 my-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm flex flex-col items-center justify-center py-16 text-center">
            <DevicePhoneMobileIcon className="size-8 text-gray-700 light:text-gray-300 mb-3" />
            <p className="text-sm font-medium text-gray-400 light:text-gray-600">Search Ads is only available for iOS apps</p>
            <p className="text-xs text-gray-600 light:text-gray-400 mt-1">Apple Search Ads doesn&apos;t apply to Android listings.</p>
          </div>
        ) : connLoading ? (
          <div className="mx-6 my-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm flex items-center justify-center py-16">
            <p className="text-sm text-gray-500">Loading…</p>
          </div>
        ) : !connection?.connected ? (
          <div className="mx-6 my-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm flex flex-col items-center justify-center py-16 text-center">
            <BanknotesIcon className="size-8 text-gray-700 light:text-gray-300 mb-3" />
            <p className="text-sm font-medium text-gray-400 light:text-gray-600">Apple Search Ads isn&apos;t connected yet</p>
            {activeApp.id && activeApp.id !== "__preview__" ? (
              <p className="text-xs text-gray-600 light:text-gray-400 mt-1">
                <Link
                  href={`/dashboard/apps/${activeApp.id}/settings#apple-search-ads`}
                  className="text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 transition-colors"
                >
                  Connect it in Settings
                </Link>
                . One connection covers every app in the workspace.
              </p>
            ) : (
              <p className="text-xs text-gray-600 light:text-gray-400 mt-1">Follow this app to connect Apple Search Ads from its Settings page.</p>
            )}
          </div>
        ) : (
          <>
            {error && (
              <div className="mx-6 mt-4 flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
                <ExclamationTriangleIcon className="size-4 shrink-0" />
                {error}
              </div>
            )}

            {loading ? (
              <div className="mx-6 my-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm flex items-center justify-center py-16">
                <p className="text-sm text-gray-500">Loading…</p>
              </div>
            ) : keywords.length === 0 && !error ? (
              <div className="mx-6 my-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm flex flex-col items-center justify-center py-16 text-center">
                <AdjustmentsHorizontalIcon className="size-8 text-gray-700 light:text-gray-300 mb-3" />
                <p className="text-sm font-medium text-gray-400 light:text-gray-600">No active campaigns found for this app</p>
                <p className="text-xs text-gray-600 light:text-gray-400 mt-1">This Apple Search Ads account isn&apos;t running campaigns for this app&apos;s App Store listing.</p>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-4 px-6 pt-4">
                  <StatCard label="Pause candidates" value={String(pauseCount)} tone="amber" />
                  <StatCard label="Scale candidates" value={String(scaleCount)} tone="emerald" />
                  <button
                    onClick={loadKeywords}
                    disabled={loading}
                    className="flex items-center gap-1.5 rounded-lg bg-[#0a0a0c] light:bg-gray-50 hover:ring-indigo-500/40 disabled:opacity-50 px-3 py-2 text-xs font-medium text-gray-300 light:text-gray-700 hover:text-white light:hover:text-gray-900 transition-colors self-start"
                  >
                    <ArrowPathIcon className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
                    Refresh
                  </button>
                </div>
                <div className="mt-4">
                  <EfficiencyTable rows={tagged} />
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
