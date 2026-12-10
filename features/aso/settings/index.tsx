"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { ExclamationTriangleIcon, CheckCircleIcon, ArrowPathIcon, ArrowTrendingUpIcon, BanknotesIcon } from "@heroicons/react/24/outline";
import { AppHeader } from "@/features/aso/AppHeader";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { FeatureLocked } from "@/features/subscription/FeatureLocked";
import { ConnectAsaForm } from "@/features/asa/active-bids/ConnectAsaForm";
import type { App } from "@/libs/contracts";
import type { ConnectionStatus, OtherAppsResult } from "@/libs/store-connections/types";
import type { AsaConnectionStatus } from "@/libs/asa-connections/types";
import { useLatestRequest } from "@/features/dashboard/useLatestRequest";

type Props = { app: App };

function StatusBadge({ connection }: { connection: ConnectionStatus }) {
  if (!connection.connected) {
    return <span className="text-xs text-gray-500">Not connected</span>;
  }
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

type ConnectFormProps = {
  appId: string;
  otherAppsCount: number;
  onConnected: (otherApps: OtherAppsResult | null) => void;
};

function storeAppsLabel(store: "ios" | "android", count: number) {
  return `${count} other ${store === "ios" ? "iOS" : "Android"} app${count === 1 ? "" : "s"}`;
}

function OtherAppsCheckbox({ store, count, checked, onChange }: {
  store: "ios" | "android"; count: number; checked: boolean; onChange: (checked: boolean) => void;
}) {
  if (count === 0) return null;
  return (
    <label className="flex items-start gap-2 text-xs text-gray-400 light:text-gray-600 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 accent-indigo-500"
      />
      <span>
        Also connect my {storeAppsLabel(store, count)} with these credentials. Apps this account
        doesn&apos;t own are skipped.
      </span>
    </label>
  );
}

function OtherAppsSummary({ result }: { result: OtherAppsResult }) {
  if (!result.connected.length && !result.failed.length) return null;
  return (
    <div className="rounded-lg bg-white/[0.03] light:bg-black/[0.03] px-3.5 py-3 space-y-1.5 text-xs">
      {result.connected.length > 0 && (
        <p className="flex items-start gap-1.5 text-emerald-400 light:text-emerald-700">
          <CheckCircleIcon className="size-3.5 shrink-0 mt-px" />
          <span>Also connected: {result.connected.join(", ")}. Their download history syncs in the next few minutes.</span>
        </p>
      )}
      {result.failed.map((f) => (
        <p key={f.name} className="flex items-start gap-1.5 text-gray-500">
          <ExclamationTriangleIcon className="size-3.5 shrink-0 mt-px" />
          <span>{f.name}: {f.error}</span>
        </p>
      ))}
    </div>
  );
}

function IosConnectForm({ appId, otherAppsCount, onConnected }: ConnectFormProps) {
  const [issuerId, setIssuerId] = useState("");
  const [keyId, setKeyId] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [vendorNumber, setVendorNumber] = useState("");
  const [connectOthers, setConnectOthers] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPrivateKey(String(reader.result ?? ""));
    reader.readAsText(file);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/${appId}/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ issuerId, keyId, privateKey, vendorNumber, connectOtherApps: connectOthers && otherAppsCount > 0 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Couldn't connect this app.");
        return;
      }
      onConnected(data.otherApps ?? null);
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-gray-400 light:text-gray-600 mb-1.5">Issuer ID</label>
          <input
            value={issuerId}
            onChange={(e) => setIssuerId(e.target.value)}
            placeholder="69a6de7f-...-47e3-e053-5b8c7c11a4d1"
            required
            className="w-full rounded-lg bg-[#0a0a0c] light:bg-gray-50 focus:ring-indigo-500/40 outline-none px-3 py-2 text-sm text-gray-200 light:text-gray-800 placeholder-gray-600 light:placeholder-gray-400 transition-all"
          />
          <p className="mt-1 text-[11px] text-gray-600 light:text-gray-400">
            App Store Connect → Users and Access → Integrations
          </p>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-400 light:text-gray-600 mb-1.5">Key ID</label>
          <input
            value={keyId}
            onChange={(e) => setKeyId(e.target.value)}
            placeholder="2X9R4HXF34"
            required
            className="w-full rounded-lg bg-[#0a0a0c] light:bg-gray-50 focus:ring-indigo-500/40 outline-none px-3 py-2 text-sm text-gray-200 light:text-gray-800 placeholder-gray-600 light:placeholder-gray-400 transition-all"
          />
          <p className="mt-1 text-[11px] text-gray-600 light:text-gray-400">
            Shown next to the key you generate on that same page
          </p>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-400 light:text-gray-600 mb-1.5">Vendor Number</label>
          <input
            value={vendorNumber}
            onChange={(e) => setVendorNumber(e.target.value)}
            placeholder="e.g. 12345678"
            required
            className="w-full rounded-lg bg-[#0a0a0c] light:bg-gray-50 focus:ring-indigo-500/40 outline-none px-3 py-2 text-sm text-gray-200 light:text-gray-800 placeholder-gray-600 light:placeholder-gray-400 transition-all"
          />
          <p className="mt-1 text-[11px] text-gray-600 light:text-gray-400">
            App Store Connect → Reports
          </p>
        </div>
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-medium text-gray-400 light:text-gray-600">Private key (.p8)</label>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-xs text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 transition-colors"
            >
              Upload file
            </button>
            <input ref={fileInputRef} type="file" accept=".p8" className="hidden" onChange={handleFileChosen} />
          </div>
          <textarea
            value={privateKey}
            onChange={(e) => setPrivateKey(e.target.value)}
            placeholder="-----BEGIN PRIVATE KEY-----&#10;...&#10;-----END PRIVATE KEY-----"
            required
            rows={6}
            className="w-full rounded-lg bg-[#0a0a0c] light:bg-gray-50 focus:ring-indigo-500/40 outline-none px-3 py-2 text-xs font-mono text-gray-200 light:text-gray-800 placeholder-gray-600 light:placeholder-gray-400 transition-all"
          />
          <p className="mt-1 text-[11px] text-gray-600 light:text-gray-400">
            App Store Connect → Users and Access → Integrations, shown right after you generate the key. Only downloadable once, so save the file.
          </p>
        </div>

        <OtherAppsCheckbox store="ios" count={otherAppsCount} checked={connectOthers} onChange={setConnectOthers} />

        {error && (
          <div className="flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
            <ExclamationTriangleIcon className="size-4 shrink-0" />
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="flex items-center gap-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:bg-indigo-500/50 disabled:cursor-wait px-4 py-2 text-xs font-semibold text-white transition-colors"
        >
          {submitting && <span className="size-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />}
          {submitting ? "Validating…" : "Connect"}
        </button>
      </form>

      <div className="rounded-lg bg-white/[0.03] light:bg-black/[0.03] px-3.5 py-3">
        <p className="text-[11px] font-medium text-gray-400 light:text-gray-600 mb-1.5">Before connecting</p>
        <ol className="text-[11px] text-gray-500 list-decimal list-inside space-y-1.5">
          <li>
            In App Store Connect, go to Users and Access → Integrations → App Store Connect API, then
            copy the Issuer ID shown at the top of that page.
          </li>
          <li>
            Click Generate API Key (or the + button). Name it whatever you like, and under Access
            select a role that includes report access, such as Finance or Admin. App Manager alone
            usually does not grant Sales Report access.
          </li>
          <li>
            Once generated, copy the Key ID shown next to the new key, and download the .p8 file
            immediately. Apple only allows the download once, so save it somewhere safe.
          </li>
          <li>
            Separately, find your Vendor Number under Reports. It is not on the Integrations page
            and is easy to miss.
          </li>
        </ol>
      </div>
    </div>
  );
}

function AndroidConnectForm({ appId, otherAppsCount, onConnected }: ConnectFormProps) {
  const [serviceAccountJson, setServiceAccountJson] = useState("");
  const [bucketId, setBucketId] = useState("");
  const [connectOthers, setConnectOthers] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setServiceAccountJson(String(reader.result ?? ""));
    reader.readAsText(file);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/${appId}/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceAccountJson, bucketId, connectOtherApps: connectOthers && otherAppsCount > 0 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Couldn't connect this app.");
        return;
      }
      onConnected(data.otherApps ?? null);
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-gray-400 light:text-gray-600 mb-1.5">Cloud Storage bucket ID</label>
          <input
            value={bucketId}
            onChange={(e) => setBucketId(e.target.value)}
            placeholder="gs://pubsite_prod_rev_01234567890987654321"
            required
            className="w-full rounded-lg bg-[#0a0a0c] light:bg-gray-50 focus:ring-indigo-500/40 outline-none px-3 py-2 text-sm text-gray-200 light:text-gray-800 placeholder-gray-600 light:placeholder-gray-400 transition-all"
          />
          <p className="mt-1 text-[11px] text-gray-600 light:text-gray-400">
            Play Console → Download reports → Statistics → Copy Cloud Storage URI
          </p>
        </div>
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-medium text-gray-400 light:text-gray-600">Service account JSON key</label>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-xs text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 transition-colors"
            >
              Upload file
            </button>
            <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleFileChosen} />
          </div>
          <textarea
            value={serviceAccountJson}
            onChange={(e) => setServiceAccountJson(e.target.value)}
            placeholder='{"type": "service_account", "client_email": "...", "private_key": "..."}'
            required
            rows={6}
            className="w-full rounded-lg bg-[#0a0a0c] light:bg-gray-50 focus:ring-indigo-500/40 outline-none px-3 py-2 text-xs font-mono text-gray-200 light:text-gray-800 placeholder-gray-600 light:placeholder-gray-400 transition-all"
          />
          <p className="mt-1 text-[11px] text-gray-600 light:text-gray-400">
            Google Cloud Console → IAM &amp; Admin → Service Accounts → Keys
          </p>
        </div>

        <OtherAppsCheckbox store="android" count={otherAppsCount} checked={connectOthers} onChange={setConnectOthers} />

        {error && (
          <div className="flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
            <ExclamationTriangleIcon className="size-4 shrink-0" />
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="flex items-center gap-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:bg-indigo-500/50 disabled:cursor-wait px-4 py-2 text-xs font-semibold text-white transition-colors"
        >
          {submitting && <span className="size-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />}
          {submitting ? "Validating…" : "Connect"}
        </button>
      </form>

      <div className="rounded-lg bg-white/[0.03] light:bg-black/[0.03] px-3.5 py-3">
        <p className="text-[11px] font-medium text-gray-400 light:text-gray-600 mb-1.5">Before connecting</p>
        <ol className="text-[11px] text-gray-500 list-decimal list-inside space-y-1.5">
          <li>Google Cloud Console: create a service account in any project, then add a JSON key for it under Keys.</li>
          <li>
            Play Console → Users and permissions → Invite new users: enter the service account&apos;s email
            and, under Account permissions, turn on &quot;View app information and download bulk reports&quot;.
          </li>
          <li>Play Console → Download reports → Statistics: click Copy Cloud Storage URI and paste it into the bucket field.</li>
          <li>Google can take up to 24 hours to apply new access. If connecting fails with an access error, try again later.</li>
        </ol>
      </div>
    </div>
  );
}

export default function AppConnectionSettings({ app }: Props) {
  const planSlug = usePlanSlug();
  // Only gates connecting for the first time — an already-connected app
  // stays manageable here (status/sync/disconnect) even after a downgrade,
  // so a workspace that drops below Pro can still remove its own
  // credentials instead of being locked out of its own settings. The actual
  // value display in Keyword Research/Performance re-checks the plan on
  // every load regardless, so nothing gated is exposed by leaving this
  // reachable.
  const downloadsLocked = !isPlanAtLeast(planSlug, "pro");
  const asaLocked = !isPlanAtLeast(planSlug, "pro");
  const [connection, setConnection] = useState<ConnectionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [otherAppsResult, setOtherAppsResult] = useState<OtherAppsResult | null>(null);
  const [connectingOthers, setConnectingOthers] = useState(false);
  const [connectOthersError, setConnectOthersError] = useState<string | null>(null);

  const [asaConnection, setAsaConnection] = useState<AsaConnectionStatus | null>(null);
  const [asaLoading, setAsaLoading] = useState(true);
  const [asaDisconnecting, setAsaDisconnecting] = useState(false);

  // No synchronous setState call at the top of this function — `loading`
  // already starts true (see useState above), and refreshes triggered by
  // handleSync/handleDisconnect intentionally don't flip it back on, so the
  // whole panel doesn't flash back to the skeleton (those already have their
  // own button-level spinners).
  // Only the latest call's response is applied (see useLatestRequest).
  const nextStatusRequest = useLatestRequest();
  const loadStatus = useCallback(() => {
    const isLatest = nextStatusRequest();
    return fetch(`/api/apps/${app.id}/connect`)
      .then((res) => res.json())
      .then((data: ConnectionStatus) => { if (isLatest()) setConnection(data); })
      .catch(() => { if (isLatest()) setConnection({ connected: false }); })
      .finally(() => { if (isLatest()) setLoading(false); });
  }, [app.id, nextStatusRequest]);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  // Belt-and-suspenders alongside next/link's own hash-scroll (which the
  // "Connect it in Settings" link on Active Bids relies on): retries for a
  // couple seconds instead of a single one-shot attempt, since this card
  // sits behind two nested scroll containers (DashboardShell's shell plus
  // this page's own overflow-y-auto). Also re-runs when the App Store
  // Connect card above finishes loading (loading/downloadsLocked settle) —
  // that card's own loading→connected/form swap changes its height, which
  // would otherwise shift this element out from under an earlier scroll.
  useEffect(() => {
    if (window.location.hash !== "#apple-search-ads") return;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tryScroll = () => {
      const el = document.getElementById("apple-search-ads");
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      if (attempts++ < 20) timer = setTimeout(tryScroll, 100);
    };
    tryScroll();
    return () => clearTimeout(timer);
  }, [loading, asaLoading]);

  async function handleSync() {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch(`/api/apps/${app.id}/sync-downloads`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) { setSyncError(data.error ?? "Sync failed."); }
      await loadStatus();
    } catch {
      setSyncError("Couldn't reach the server.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleConnected(otherApps: OtherAppsResult | null) {
    setOtherAppsResult(otherApps);
    await loadStatus();
  }

  async function handleConnectOthers() {
    setConnectingOthers(true);
    setConnectOthersError(null);
    try {
      const res = await fetch(`/api/apps/${app.id}/connect/others`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) setConnectOthersError(data.error ?? "Couldn't connect your other apps.");
      else setOtherAppsResult(data.otherApps);
      await loadStatus();
    } catch {
      setConnectOthersError("Couldn't reach the server.");
    } finally {
      setConnectingOthers(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      await fetch(`/api/apps/${app.id}/connect`, { method: "DELETE" });
      setOtherAppsResult(null);
      await loadStatus();
    } finally {
      setDisconnecting(false);
    }
  }

  // Apple Search Ads is a single workspace-wide connection (not per-app —
  // see ConnectAsaForm's own note), but iOS is the only store it applies to,
  // so this card only renders for iOS apps below. Surfacing it here too,
  // alongside the per-app store connection, saves a trip to a separate
  // settings page for the common case of setting it up right after
  // connecting the app itself.
  const nextAsaRequest = useLatestRequest();
  const loadAsaStatus = useCallback(() => {
    const isLatest = nextAsaRequest();
    return fetch(`/api/asa/connect?workspaceId=${app.workspace_id}`)
      .then((res) => res.json())
      .then((data: AsaConnectionStatus) => { if (isLatest()) setAsaConnection(data); })
      .catch(() => { if (isLatest()) setAsaConnection({ connected: false }); })
      .finally(() => { if (isLatest()) setAsaLoading(false); });
  }, [app.workspace_id, nextAsaRequest]);

  useEffect(() => {
    if (app.store !== "ios") return;
    loadAsaStatus();
  }, [app.store, loadAsaStatus]);

  async function handleAsaDisconnect() {
    if (!confirm("Disconnect Apple Search Ads? This applies to every app in the workspace, not just this one.")) return;
    setAsaDisconnecting(true);
    try {
      await fetch(`/api/asa/connect?workspaceId=${app.workspace_id}`, { method: "DELETE" });
      await loadAsaStatus();
    } finally {
      setAsaDisconnecting(false);
    }
  }

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
      <AppHeader app={app} title="Settings" />

      <div className="flex-1 overflow-y-auto scroll-smooth p-6">
        {!loading && !connection?.connected && downloadsLocked ? (
          // Rendered on its own, not nested inside the card below —
          // FeatureLocked already has its own bordered card styling, so
          // wrapping it in another one just doubles up the border.
          <FeatureLocked
            title="Connecting real download data requires Pro"
            description="Pull this app's real daily download total from App Store Connect or Play Console, so Keyword Research and Performance can show an Estimated Downloads figure per keyword."
            minPlan="pro"
            icon={ArrowTrendingUpIcon}
            benefits={[
              "Real daily download totals for apps you own",
              "Estimated Downloads per keyword in Keyword Research and Performance",
              "Manual or automatic daily sync",
            ]}
          />
        ) : (
        <div className="w-full rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.07] light:border-black/[0.08]">
            <h2 className="text-sm font-semibold text-white light:text-gray-900">
              {app.store === "ios" ? "App Store Connect" : "Google Play Console"}
            </h2>
            <p className="mt-1 text-xs text-gray-500">
              Connect this app to pull its real daily download total, so the keyword research
              table can show an Estimated Downloads figure per keyword instead of no data at all.
              Neither store attributes downloads to specific search terms, so this splits the real
              total across your tracked keywords by search volume and current rank. One credential
              covers every country you track this app in — connecting or disconnecting here applies
              to all of them, not just this storefront.
            </p>
          </div>

          <div className="p-5">
            {loading ? (
              <div className="h-20 flex items-center justify-center">
                <span className="size-4 rounded-full border-2 border-gray-600 border-t-gray-300 animate-spin" />
              </div>
            ) : connection?.connected ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <StatusBadge connection={connection} />
                  {connection.lastSyncedOn && (
                    <span className="text-xs text-gray-600 light:text-gray-400">Last synced {connection.lastSyncedOn}</span>
                  )}
                </div>
                {connection.displayLabel && (
                  <p className="text-xs text-gray-500">{connection.displayLabel}</p>
                )}
                {connection.status === "error" && connection.lastError && (
                  <div className="flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
                    <ExclamationTriangleIcon className="size-4 shrink-0" />
                    {connection.lastError}
                  </div>
                )}
                {syncError && (
                  <div className="flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
                    <ExclamationTriangleIcon className="size-4 shrink-0" />
                    {syncError}
                  </div>
                )}
                {connectOthersError && (
                  <div className="flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
                    <ExclamationTriangleIcon className="size-4 shrink-0" />
                    {connectOthersError}
                  </div>
                )}
                {otherAppsResult && <OtherAppsSummary result={otherAppsResult} />}
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleSync}
                    disabled={syncing}
                    className="flex items-center gap-1.5 rounded-lg bg-[#0a0a0c] light:bg-gray-50 hover:ring-indigo-500/40 disabled:opacity-50 px-3 py-2 text-xs font-medium text-gray-300 light:text-gray-700 hover:text-white light:hover:text-gray-900 transition-colors"
                  >
                    <ArrowPathIcon className={`size-3.5 ${syncing ? "animate-spin" : ""}`} />
                    {syncing ? "Syncing…" : "Sync now"}
                  </button>
                  {!downloadsLocked && (connection.unconnectedOtherApps ?? 0) > 0 && (
                    <button
                      onClick={handleConnectOthers}
                      disabled={connectingOthers}
                      className="rounded-lg bg-[#0a0a0c] light:bg-gray-50 hover:ring-indigo-500/40 disabled:opacity-50 px-3 py-2 text-xs font-medium text-gray-300 light:text-gray-700 hover:text-white light:hover:text-gray-900 transition-colors"
                    >
                      {connectingOthers ? "Connecting…" : `Use for my ${storeAppsLabel(app.store, connection.unconnectedOtherApps!)}`}
                    </button>
                  )}
                  <button
                    onClick={handleDisconnect}
                    disabled={disconnecting}
                    className="rounded-lg px-3 py-2 text-xs font-medium text-gray-500 hover:text-red-400 light:hover:text-red-600 transition-colors"
                  >
                    {disconnecting ? "Disconnecting…" : "Disconnect"}
                  </button>
                </div>
              </div>
            ) : app.store === "ios" ? (
              <IosConnectForm appId={app.id} otherAppsCount={connection?.unconnectedOtherApps ?? 0} onConnected={handleConnected} />
            ) : (
              <AndroidConnectForm appId={app.id} otherAppsCount={connection?.unconnectedOtherApps ?? 0} onConnected={handleConnected} />
            )}
          </div>
        </div>
        )}

        {app.store === "ios" && (
          !asaLoading && asaLocked ? (
            // Same treatment as the App Store Connect lock panel above —
            // no header card around it, FeatureLocked draws its own.
            <div id="apple-search-ads" className="scroll-mt-6">
              <FeatureLocked
                title="Connecting Apple Search Ads requires Pro"
                description="Connect your Apple Search Ads account to power Bid Suggestions and Active Bids. One connection covers every app it runs campaigns for, not just this one, so connecting or disconnecting here applies workspace-wide."
                minPlan="pro"
                icon={BanknotesIcon}
                benefits={[
                  "See every campaign, ad group, and keyword you're actively bidding on",
                  "Bid Suggestions prioritized using your real spend, impressions, and installs data",
                  "One connection covers every app running Apple Search Ads campaigns",
                ]}
              />
            </div>
          ) : (
            <div id="apple-search-ads" className="mt-6 w-full rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm overflow-hidden scroll-mt-6">
              <div className="px-5 py-4 border-b border-white/[0.07] light:border-black/[0.08]">
                <h2 className="text-sm font-semibold text-white light:text-gray-900">Apple Search Ads</h2>
                <p className="mt-1 text-xs text-gray-500">
                  Connect your Apple Search Ads account to power Bid Suggestions and Active Bids. One
                  connection covers every app it runs campaigns for, not just this one, so connecting or
                  disconnecting here applies workspace-wide.
                </p>
              </div>

              <div className="p-5">
                {asaLoading ? (
                  <div className="h-20 flex items-center justify-center">
                    <span className="size-4 rounded-full border-2 border-gray-600 border-t-gray-300 animate-spin" />
                  </div>
                ) : asaConnection?.connected ? (
                  <div className="space-y-4">
                    <StatusBadge connection={asaConnection} />
                    {asaConnection.displayLabel && (
                      <p className="text-xs text-gray-500">{asaConnection.displayLabel}</p>
                    )}
                    {asaConnection.status === "error" && asaConnection.lastError && (
                      <div className="flex items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2.5 text-xs text-red-400 light:text-red-600">
                        <ExclamationTriangleIcon className="size-4 shrink-0" />
                        {asaConnection.lastError}
                      </div>
                    )}
                    <button
                      onClick={handleAsaDisconnect}
                      disabled={asaDisconnecting}
                      className="rounded-lg px-3 py-2 text-xs font-medium text-gray-500 hover:text-red-400 light:hover:text-red-600 transition-colors"
                    >
                      {asaDisconnecting ? "Disconnecting…" : "Disconnect"}
                    </button>
                  </div>
                ) : (
                  <ConnectAsaForm workspaceId={app.workspace_id} onConnected={setAsaConnection} />
                )}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
