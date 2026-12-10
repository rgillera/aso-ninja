"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  BanknotesIcon, ExclamationTriangleIcon, CheckCircleIcon, ArrowPathIcon,
  InformationCircleIcon, MagnifyingGlassIcon, DevicePhoneMobileIcon,
} from "@heroicons/react/24/outline";
import { AppHeader } from "@/features/aso/AppHeader";
import { useActiveApp, useActiveAppResolving, ActiveAppLoading } from "@/features/dashboard/ActiveAppContext";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { useWorkspaceId } from "@/features/dashboard/WorkspaceContext";
import { FeatureLocked } from "@/features/subscription/FeatureLocked";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { ActiveBidsTable } from "./ActiveBidsTable";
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

function StatusBadge({ connection }: { connection: AsaConnectionStatus }) {
  if (connection.status === "error") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-400 light:text-red-600">
        <ExclamationTriangleIcon className="size-3.5" />
        Connection error
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 light:text-emerald-700">
      <CheckCircleIcon className="size-3.5" />
      Connected
    </span>
  );
}

export default function ActiveBidsPage() {
  const activeApp = useActiveApp();
  const planSlug = usePlanSlug();
  const workspaceId = useWorkspaceId();
  const locked = !isPlanAtLeast(planSlug, "pro");

  const [connection, setConnection] = useState<AsaConnectionStatus | null>(null);
  const [connLoading, setConnLoading] = useState(true);
  const [disconnecting, setDisconnecting] = useState(false);

  const [keywords, setKeywords] = useState<AsaKeywordRow[]>([]);
  const [kwLoading, setKwLoading] = useState(false);
  const [kwError, setKwError] = useState<string | null>(null);
  const [reportWarning, setReportWarning] = useState<string | null>(null);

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
    if (!appId || appStore !== "ios" || !connected) { setKwLoading(false); return; }
    setKwLoading(true);
    setKwError(null);
    fetch(`/api/asa/keywords?appId=${appId}`)
      .then((r) => r.json())
      .then((data: { keywords?: AsaKeywordRow[]; reportWarning?: string | null; error?: string }) => {
        if (!isLatest()) return;
        if (data.error) { setKwError(data.error); return; }
        setKeywords(data.keywords ?? []);
        setReportWarning(data.reportWarning ?? null);
      })
      .catch(() => { if (isLatest()) setKwError("Couldn't reach the server."); })
      .finally(() => { if (isLatest()) setKwLoading(false); });
  }, [appId, appStore, connected, nextKwRequest]);

  useEffect(() => { loadKeywords(); }, [loadKeywords]);

  async function handleDisconnect() {
    if (!workspaceId) return;
    setDisconnecting(true);
    try {
      await fetch(`/api/asa/connect?workspaceId=${workspaceId}`, { method: "DELETE" });
      setKeywords([]);
      await loadConnection();
    } finally {
      setDisconnecting(false);
    }
  }

  if (locked) {
    return (
      <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
        <AppHeader app={activeApp ?? null} title="Active Bids" />
        <FeatureLocked
          minPlan="pro"
          icon={BanknotesIcon}
          title="Search Ads is a Pro feature"
          description="Upgrade to Pro or above to pull the real keywords your apps are bidding on in Apple Search Ads."
          benefits={[
            "See every campaign, ad group, and keyword you're actively bidding on",
            "Current bid, spend, impressions, taps, and installs per keyword",
            "Pulled live from your connected Apple Search Ads account",
          ]}
        />
      </div>
    );
  }

  if (!activeApp) return <NoAppSelected />;

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
      <AppHeader app={activeApp} title="Active Bids" />
      <div className="flex items-center gap-1.5 px-6 pt-3 text-xs text-gray-500">
        <InformationCircleIcon className="size-3.5 text-gray-600 light:text-gray-400 shrink-0" />
        Pulled live from your connected Apple Search Ads account, not an estimate.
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
            <div className="mx-6 mt-4 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm px-5 py-3 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <StatusBadge connection={connection} />
                {connection.displayLabel && <span className="text-xs text-gray-500">{connection.displayLabel}</span>}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={loadKeywords}
                  disabled={kwLoading}
                  className="flex items-center gap-1.5 rounded-lg bg-[#0a0a0c] light:bg-gray-50 hover:ring-indigo-500/40 disabled:opacity-50 px-3 py-2 text-xs font-medium text-gray-300 light:text-gray-700 hover:text-white light:hover:text-gray-900 transition-colors"
                >
                  <ArrowPathIcon className={`size-3.5 ${kwLoading ? "animate-spin" : ""}`} />
                  {kwLoading ? "Syncing…" : "Sync now"}
                </button>
                <button
                  onClick={handleDisconnect}
                  disabled={disconnecting}
                  className="rounded-lg px-3 py-2 text-xs font-medium text-gray-500 hover:text-red-400 light:hover:text-red-600 transition-colors"
                >
                  {disconnecting ? "Disconnecting…" : "Disconnect"}
                </button>
              </div>
            </div>

            {connection.status === "error" && connection.lastError && (
              <div className="mx-6 mt-4 flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
                <ExclamationTriangleIcon className="size-4 shrink-0" />
                {connection.lastError}
              </div>
            )}
            {reportWarning && (
              <div className="mx-6 mt-4 flex items-center gap-2 rounded-lg bg-amber-500/10 px-3 py-2.5 text-xs text-amber-400 light:text-amber-700">
                <ExclamationTriangleIcon className="size-4 shrink-0" />
                {reportWarning}
              </div>
            )}
            {kwError && (
              <div className="mx-6 mt-4 flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
                <ExclamationTriangleIcon className="size-4 shrink-0" />
                {kwError}
              </div>
            )}

            {kwLoading ? (
              <div className="mx-6 my-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm flex items-center justify-center py-16">
                <p className="text-sm text-gray-500">Loading…</p>
              </div>
            ) : keywords.length === 0 && !kwError ? (
              <div className="mx-6 my-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm flex flex-col items-center justify-center py-16 text-center">
                <BanknotesIcon className="size-8 text-gray-700 light:text-gray-300 mb-3" />
                <p className="text-sm font-medium text-gray-400 light:text-gray-600">No active campaigns found for this app</p>
                <p className="text-xs text-gray-600 light:text-gray-400 mt-1">This Apple Search Ads account isn&apos;t running campaigns for this app&apos;s App Store listing.</p>
              </div>
            ) : (
              <div className="mt-4">
                <ActiveBidsTable rows={keywords} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
