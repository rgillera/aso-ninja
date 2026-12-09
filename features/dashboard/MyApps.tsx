"use client";

import { Fragment, useState, useMemo, useRef, useEffect, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  PlusIcon,
  DevicePhoneMobileIcon,
  MagnifyingGlassIcon,
  GlobeAltIcon,
  ChevronDownIcon,
  CheckIcon,
  PencilSquareIcon,
  CheckCircleIcon,
  TrashIcon,
  XMarkIcon,
  ArrowTrendingUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronDoubleLeftIcon,
  ChevronDoubleRightIcon,
} from "@heroicons/react/24/outline";
import { deleteAppAction } from "@/features/app/actions";
import { removeRecentEntry } from "@/features/dashboard/recentApps";
import { useSelectApp } from "@/features/dashboard/SelectAppContext";
import type { App } from "@/libs/contracts";
import { countryFlag, COUNTRY_MAP } from "@/libs/countries";

type Props = {
  apps: App[];
  workspaceId: string;
  connectedAppIds: string[];
};

function IosIcon() {
  return <img src="/app-store.svg" alt="App Store" className="size-5" />;
}

function AndroidIcon() {
  return <img src="/google-play.svg" alt="Google Play" className="size-5" />;
}


type AppGroup = {
  key: string;
  primary: App;
  entries: App[];
};

const PAGE_SIZE = 10;

function groupApps(apps: App[]): AppGroup[] {
  const map = new Map<string, App[]>();
  for (const app of apps) {
    const key = `${app.store}::${app.bundle_id}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(app);
  }
  // Store names are per storefront (a rename can land in US only), so the
  // card takes its name from the US row and lists US first, next to it. The
  // rest go alphabetically so the same app reads the same on both stores.
  const isUs = (a: App) => (a.country ?? "US").toUpperCase() === "US";
  const byCountry = (a: App, b: App) => (a.country ?? "").localeCompare(b.country ?? "");
  return [...map.entries()].map(([key, entries]) => {
    const sorted = [...entries.filter(isUs), ...entries.filter((a) => !isUs(a)).sort(byCountry)];
    return { key, primary: sorted[0], entries: sorted };
  });
}

function ConfirmRemoveDialog({
  group,
  onConfirm,
  onCancel,
}: {
  group: AppGroup;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { primary } = group;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl bg-[#141417] light:bg-white shadow-2xl light:shadow-black/10 p-6">
        <div className="flex items-center gap-3 mb-4">
          {primary.icon_url ? (
            <img src={primary.icon_url} alt={primary.name} className="size-10 rounded-xl object-cover shrink-0" />
          ) : (
            <div className="size-10 rounded-xl bg-[#0a0a0c] light:bg-gray-100 flex items-center justify-center shrink-0">
              <DevicePhoneMobileIcon className="size-5 text-gray-600 light:text-gray-400" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white light:text-gray-900 truncate">{primary.name}</p>
            <p className="text-xs text-gray-500 truncate">{primary.bundle_id}</p>
          </div>
        </div>

        <p className="text-sm text-gray-300 light:text-gray-700 mb-2">
          Remove <span className="font-semibold text-white light:text-gray-900">{primary.name}</span> from your followed apps?
        </p>
        <p className="text-xs text-red-400/80 light:text-red-600 mb-6">
          All tracked keywords and metrics for this app will be permanently deleted. This cannot be undone.
        </p>

        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 rounded-lg bg-white/[0.06] light:bg-black/[0.05] px-4 py-2.5 text-sm font-medium text-gray-300 light:text-gray-700 hover:bg-white/[0.10] light:hover:bg-black/[0.08] hover:text-white light:hover:text-gray-900 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 rounded-lg bg-red-500/90 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-500 transition-colors"
          >
            Remove
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfirmRemoveCountryDialog({
  group,
  entry,
  onConfirm,
  onCancel,
}: {
  group: AppGroup;
  entry: App;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { primary } = group;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl bg-[#141417] light:bg-white shadow-2xl light:shadow-black/10 p-6">
        <div className="flex items-center gap-3 mb-4">
          {primary.icon_url ? (
            <img src={primary.icon_url} alt={primary.name} className="size-10 rounded-xl object-cover shrink-0" />
          ) : (
            <div className="size-10 rounded-xl bg-[#0a0a0c] light:bg-gray-100 flex items-center justify-center shrink-0">
              <DevicePhoneMobileIcon className="size-5 text-gray-600 light:text-gray-400" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white light:text-gray-900 truncate">{primary.name}</p>
            <p className="text-xs text-gray-500 truncate">{primary.bundle_id}</p>
          </div>
        </div>

        <p className="text-sm text-gray-300 light:text-gray-700 mb-2">
          Stop tracking <span className="font-semibold text-white light:text-gray-900">{primary.name}</span> in{" "}
          <span className="font-semibold text-white light:text-gray-900">
            {countryFlag(entry.country ?? "")} {COUNTRY_MAP[entry.country ?? ""] ?? entry.country}
          </span>?
        </p>
        <p className="text-xs text-red-400/80 light:text-red-600 mb-6">
          All tracked keywords and metrics for this country will be permanently deleted. This cannot be undone.
        </p>

        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 rounded-lg bg-white/[0.06] light:bg-black/[0.05] px-4 py-2.5 text-sm font-medium text-gray-300 light:text-gray-700 hover:bg-white/[0.10] light:hover:bg-black/[0.08] hover:text-white light:hover:text-gray-900 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 rounded-lg bg-red-500/90 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-500 transition-colors"
          >
            Remove
          </button>
        </div>
      </div>
    </div>
  );
}

const COUNTRIES_PER_LINE = 10;

function AppRow({
  group,
  connected,
  onRequestDelete,
  onRequestRemoveCountry,
}: {
  group: AppGroup;
  connected: boolean;
  onRequestDelete: (group: AppGroup) => void;
  onRequestRemoveCountry: (group: AppGroup, entry: App) => void;
}) {
  const { primary, entries } = group;
  // Each country is its own apps row, so one country can be paused while
  // another keeps updating — only badge the whole app when all of them are.
  const allFrozen = entries.every((e) => e.status === "frozen");
  const selectApp = useSelectApp();
  const router = useRouter();
  const [editingCountries, setEditingCountries] = useState(false);
  const canEditCountries = entries.length > 1;
  const showRemoveCountry = editingCountries && canEditCountries;

  // Scoped to one country entry, so the keyword pages open with that
  // country's tracked app selected rather than always the primary one.
  function goToKeywordsPage(entry: App, path: string) {
    return (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      selectApp({
        name: entry.name,
        iconUrl: entry.icon_url,
        store: entry.store,
        bundleId: entry.bundle_id,
        storeId: entry.store_id,
        country: entry.country ?? "US",
        href: `/dashboard/apps/${entry.id}/report`,
        trackedId: entry.id,
      });
      router.push(path);
    };
  }

  return (
    <div className="flex items-center gap-4 px-5 py-3.5 hover:bg-white/[0.03] light:hover:bg-black/[0.03] transition-colors group">
      {/* Store icon */}
      <div className="shrink-0">
        {primary.store === "ios" ? <IosIcon /> : <AndroidIcon />}
      </div>

      {/* App icon — links to first entry */}
      <Link href={`/dashboard/apps/${primary.id}/report`} className="shrink-0">
        {primary.icon_url ? (
          <img src={primary.icon_url} alt={primary.name} className="size-10 rounded-xl object-cover" />
        ) : (
          <div className="size-10 rounded-xl bg-gray-700 light:bg-gray-200 flex items-center justify-center">
            <DevicePhoneMobileIcon className="size-5 text-gray-500" />
          </div>
        )}
      </Link>

      {/* Name + bundle — links to first entry */}
      <Link href={`/dashboard/apps/${primary.id}/report`} className={`flex-1 min-w-[10rem] ${allFrozen ? "opacity-60" : ""}`}>
        <p className="text-sm font-semibold text-white light:text-gray-900 truncate flex items-center gap-1.5">
          <span
            className="truncate"
            title={entries.length > 1 && primary.country
              ? `Name from the ${primary.country.toUpperCase()} ${primary.store === "ios" ? "App Store" : "Google Play"}`
              : undefined}
          >
            {primary.name}
          </span>
          {allFrozen && (
            <span
              className="inline-flex items-center rounded-full bg-amber-500/10 px-1.5 py-px text-[10px] font-semibold text-amber-500 light:text-amber-700 shrink-0"
              title="This app is over your plan's limit. Upgrade to resume tracking."
            >
              Paused
            </span>
          )}
          {connected && (
            <span
              className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/10 px-1.5 py-px text-[10px] font-semibold text-emerald-500 light:text-emerald-700 shrink-0"
              title="Connected to real download data"
            >
              <CheckCircleIcon className="size-2.5" />
              Connected
            </span>
          )}
        </p>
        <p className="text-xs text-gray-500 truncate mt-0.5">{primary.bundle_id}</p>
      </Link>

      {/* Country badges + remove button */}
      <div className="flex items-center gap-2 min-w-0 shrink">
        <div className="flex flex-wrap justify-end gap-1.5 min-w-0">
          {entries.filter((app) => app.country).map((app, i) =>
            app.country ? (
              <Fragment key={app.id}>
              {/* Force a new line every COUNTRIES_PER_LINE pills */}
              {i > 0 && i % COUNTRIES_PER_LINE === 0 && <div className="basis-full h-0" aria-hidden />}
              <div
                className={`relative group/country inline-flex items-center rounded-lg bg-[#0a0a0c] light:bg-gray-50 ring-1 ring-inset ring-white/[0.08] light:ring-black/[0.08] hover:ring-white/[0.16] light:hover:ring-black/[0.16] transition-colors ${app.status === "frozen" ? "opacity-50" : ""}`}
              >
                <Link
                  href={`/dashboard/apps/${app.id}/report`}
                  onClick={(e) => e.stopPropagation()}
                  title={app.status === "frozen" ? "Paused: over your plan's app limit. Upgrade to resume tracking." : `${app.country.toUpperCase()} report`}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-gray-300 light:text-gray-700 hover:text-white light:hover:text-gray-900 hover:bg-white/[0.06] light:hover:bg-black/[0.04] transition-colors"
                >
                  <span className="text-sm leading-none">{countryFlag(app.country)}</span>
                  {app.country}
                </Link>
                {/* Keyword shortcuts: floating toolbar below the pill on hover, so pills stay compact */}
                {!showRemoveCountry && (
                  <div className={`pointer-events-none absolute left-1/2 z-20 -translate-x-1/2 top-full pt-1 opacity-0 transition-opacity group-hover/country:pointer-events-auto group-hover/country:opacity-100`}>
                    <div className="flex items-center gap-px rounded-lg bg-[#1c1c20] light:bg-white p-0.5 shadow-lg shadow-black/30 light:shadow-black/10 ring-1 ring-white/[0.1] light:ring-black/[0.08]">
                      <button
                        onClick={goToKeywordsPage(app, "/dashboard/keywords/research")}
                        className="p-1 rounded-md text-gray-400 light:text-gray-500 hover:text-indigo-400 light:hover:text-indigo-600 hover:bg-indigo-500/10 transition-colors"
                        title={`Keyword Research (${app.country.toUpperCase()})`}
                      >
                        <MagnifyingGlassIcon className="size-3" />
                      </button>
                      <button
                        onClick={goToKeywordsPage(app, "/dashboard/keywords/performance")}
                        className="p-1 rounded-md text-gray-400 light:text-gray-500 hover:text-indigo-400 light:hover:text-indigo-600 hover:bg-indigo-500/10 transition-colors"
                        title={`Keyword Performance (${app.country.toUpperCase()})`}
                      >
                        <ArrowTrendingUpIcon className="size-3" />
                      </button>
                    </div>
                  </div>
                )}
                {showRemoveCountry && (
                  <button
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onRequestRemoveCountry(group, app);
                    }}
                    title={`Stop tracking ${app.country}`}
                    className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-red-500 text-white ring-2 ring-[#141417] light:ring-white hover:bg-red-600 transition-colors"
                  >
                    <XMarkIcon className="size-2.5 stroke-[3]" />
                  </button>
                )}
              </div>
              </Fragment>
            ) : null
          )}
        </div>

        {/* Always rendered so pills line up across rows; hidden when there's only one country */}
        <button
          onClick={() => setEditingCountries((v) => !v)}
          disabled={!canEditCountries}
          aria-hidden={!canEditCountries}
          tabIndex={canEditCountries ? undefined : -1}
          className={`shrink-0 p-1.5 rounded-lg transition-all ${
            !canEditCountries
              ? "invisible"
              : showRemoveCountry
              ? "text-indigo-400 light:text-indigo-600 bg-indigo-500/10 hover:bg-indigo-500/20"
              : "opacity-0 group-hover:opacity-100 text-gray-600 light:text-gray-400 hover:text-indigo-400 light:hover:text-indigo-600 hover:bg-indigo-500/10"
          }`}
          title={showRemoveCountry ? "Done editing countries" : "Edit countries"}
        >
          {showRemoveCountry ? <CheckIcon className="size-4" /> : <PencilSquareIcon className="size-4" />}
        </button>

        <button
          onClick={() => onRequestDelete(group)}
          className="shrink-0 opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-gray-600 light:text-gray-400 hover:text-red-400 light:hover:text-red-600 hover:bg-red-500/10 transition-all"
          title="Remove app"
        >
          <TrashIcon className="size-4" />
        </button>
      </div>
    </div>
  );
}

function focusGlobalSearch() {
  window.dispatchEvent(new Event("aso:focus-search"));
}

export default function MyApps({ apps, workspaceId, connectedAppIds }: Props) {
  const [pendingDelete, setPendingDelete] = useState<AppGroup | null>(null);
  const [pendingCountryRemoval, setPendingCountryRemoval] = useState<{ group: AppGroup; entry: App } | null>(null);
  const [, startTransition] = useTransition();
  const connectedIds = useMemo(() => new Set(connectedAppIds), [connectedAppIds]);

  function handleDelete(ids: string[], bundleId: string, store: string) {
    startTransition(async () => {
      for (const id of ids) await deleteAppAction(id);
      removeRecentEntry(workspaceId, bundleId, store);
      setPendingDelete(null);
    });
  }

  function handleRemoveCountry(entryId: string) {
    startTransition(async () => {
      await deleteAppAction(entryId);
      setPendingCountryRemoval(null);
    });
  }
  const [storeFilter, setStoreFilter] = useState<"all" | "ios" | "android">("all");
  const [search, setSearch] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [selectedCountries, setSelectedCountries] = useState<Set<string>>(new Set());
  const [showCountries, setShowCountries] = useState(false);
  const [page, setPage] = useState(0);
  const countriesRef = useRef<HTMLDivElement>(null);

  const allCountries = useMemo(() => {
    const codes = new Set<string>();
    for (const a of apps) if (a.country) codes.add(a.country);
    return [...codes].sort();
  }, [apps]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (countriesRef.current && !countriesRef.current.contains(e.target as Node)) {
        setShowCountries(false);
      }
    }
    if (showCountries) document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [showCountries]);

  function toggleCountry(code: string) {
    setSelectedCountries((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code); else next.add(code);
      return next;
    });
    setPage(0);
  }

  const filtered = useMemo(() => {
    return apps.filter((a) => {
      if (storeFilter !== "all" && a.store !== storeFilter) return false;
      if (search && !a.name.toLowerCase().includes(search.toLowerCase()) && !a.bundle_id.toLowerCase().includes(search.toLowerCase())) return false;
      if (selectedCountries.size > 0 && !selectedCountries.has(a.country ?? "")) return false;
      return true;
    });
  }, [apps, storeFilter, search, selectedCountries]);

  const hasFilters = storeFilter !== "all" || search || selectedCountries.size > 0;

  const groups = useMemo(() => groupApps(filtered), [filtered]);
  const totalPages = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));

  useEffect(() => {
    if (page > totalPages - 1) setPage(0);
  }, [totalPages, page]);

  const pageGroups = groups.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <>
      {pendingDelete && (
        <ConfirmRemoveDialog
          group={pendingDelete}
          onConfirm={() => handleDelete(pendingDelete.entries.map(e => e.id), pendingDelete.primary.bundle_id, pendingDelete.primary.store)}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {pendingCountryRemoval && (
        <ConfirmRemoveCountryDialog
          group={pendingCountryRemoval.group}
          entry={pendingCountryRemoval.entry}
          onConfirm={() => handleRemoveCountry(pendingCountryRemoval.entry.id)}
          onCancel={() => setPendingCountryRemoval(null)}
        />
      )}

      <div className="p-6">
        {/* Filter bar */}
        <div className="flex items-center gap-2 mb-5 flex-wrap">
          {/* Store filter */}
          <div className="flex items-center gap-1 rounded-lg bg-[#141417] light:bg-white">
            <button
              onClick={() => { setStoreFilter("all"); setPage(0); }}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${storeFilter === "all" ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700" : "text-gray-500 hover:text-gray-300 light:hover:text-gray-700"}`}
            >
              All
            </button>
            <button
              onClick={() => { setStoreFilter("ios"); setPage(0); }}
              className={`rounded-md p-2 transition-colors ${storeFilter === "ios" ? "bg-white/10 light:bg-indigo-50" : "opacity-50 hover:opacity-80"}`}
            >
              <IosIcon />
            </button>
            <button
              onClick={() => { setStoreFilter("android"); setPage(0); }}
              className={`rounded-md p-2 transition-colors ${storeFilter === "android" ? "bg-white/10 light:bg-indigo-50" : "opacity-50 hover:opacity-80"}`}
            >
              <AndroidIcon />
            </button>
          </div>

          {/* Search */}
          {showSearch ? (
            <div className="flex items-center gap-2 rounded-lg bg-[#141417] light:bg-white px-3 py-2.5">
              <MagnifyingGlassIcon className="size-3.5 text-gray-500 shrink-0" />
              <input
                autoFocus
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                onBlur={() => { if (!search) setShowSearch(false); }}
                placeholder="Search apps…"
                className="bg-transparent text-xs text-white light:text-gray-900 placeholder-gray-600 light:placeholder-gray-400 outline-none w-36"
              />
            </div>
          ) : (
            <button
              onClick={() => setShowSearch(true)}
              className="flex items-center gap-1.5 rounded-lg bg-[#141417] light:bg-white px-3 py-2.5 text-xs text-gray-400 light:text-gray-600 hover:text-gray-200 light:hover:text-gray-800 transition-colors"
            >
              <MagnifyingGlassIcon className="size-3.5" />
              App name
              <ChevronDownIcon className="size-3 text-gray-600 light:text-gray-400" />
            </button>
          )}

          {/* Countries dropdown */}
          <div className="relative" ref={countriesRef}>
            <button
              onClick={() => setShowCountries((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg bg-[#141417] light:bg-white ring-1 px-3 py-2.5 text-xs transition-colors ${selectedCountries.size > 0 ? "text-white light:text-indigo-700 ring-indigo-500/50" : "ring-white/[0.08] light:ring-black/[0.08] text-gray-400 light:text-gray-600 hover:text-gray-200 light:hover:text-gray-800"}`}
            >
              <GlobeAltIcon className="size-3.5" />
              {selectedCountries.size > 0 ? `${selectedCountries.size} countr${selectedCountries.size === 1 ? "y" : "ies"}` : "Countries"}
              <ChevronDownIcon className={`size-3 text-gray-600 light:text-gray-400 transition-transform ${showCountries ? "rotate-180" : ""}`} />
            </button>

            {showCountries && allCountries.length > 0 && (
              <div className="absolute top-full left-0 mt-1.5 z-50 w-52 rounded-xl bg-[#141417] light:bg-white shadow-xl shadow-black/30 light:shadow-black/10 overflow-hidden">
                <div className="max-h-64 overflow-y-auto py-1">
                  {allCountries.map((code) => {
                    const active = selectedCountries.has(code);
                    return (
                      <button
                        key={code}
                        onClick={() => toggleCountry(code)}
                        className="flex items-center gap-2.5 w-full px-3 py-2 text-xs text-left hover:bg-white/[0.05] light:hover:bg-black/[0.04] transition-colors"
                      >
                        <span className={`flex items-center justify-center size-4 rounded shrink-0 ring-1 ${active ? "bg-indigo-500 ring-indigo-500" : "ring-white/20 light:ring-black/20"}`}>
                          {active && <CheckIcon className="size-3 text-white stroke-[3]" />}
                        </span>
                        <span className="text-base leading-none">{countryFlag(code)}</span>
                        <span className={`${active ? "text-white light:text-gray-900" : "text-gray-400 light:text-gray-600"}`}>
                          {COUNTRY_MAP[code] ?? code}
                        </span>
                        <span className="ml-auto text-gray-600 light:text-gray-400">{code}</span>
                      </button>
                    );
                  })}
                </div>
                {selectedCountries.size > 0 && (
                  <div className="border-t border-white/[0.07] light:border-black/[0.08] px-3 py-2">
                    <button
                      onClick={() => setSelectedCountries(new Set())}
                      className="text-xs text-gray-500 hover:text-gray-300 light:hover:text-gray-700 transition-colors"
                    >
                      Clear selection
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Clear */}
          {hasFilters && (
            <button
              onClick={() => { setStoreFilter("all"); setSearch(""); setShowSearch(false); setSelectedCountries(new Set()); setPage(0); }}
              className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-300 light:hover:text-gray-700 transition-colors px-2"
            >
              <span>×</span> Clear all
            </button>
          )}

          {/* Add app — right side; hidden on mobile, where it's redundant with
              the always-visible top search bar */}
          <div className="ml-auto hidden items-center gap-2 sm:flex">
            <button
              onClick={focusGlobalSearch}
              className="flex items-center gap-2 rounded-lg bg-[#141417] light:bg-white px-4 py-2.5 text-xs font-medium text-gray-300 light:text-gray-700 hover:text-white light:hover:text-gray-900 hover:bg-[#1d1d21] light:hover:bg-gray-50 transition-colors"
            >
              <PlusIcon className="size-3.5" />
              Add App
            </button>
          </div>
        </div>

        {/* App list */}
        {apps.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] light:border-black/[0.1] bg-[#141417]/40 light:bg-black/[0.02] py-24">
            <DevicePhoneMobileIcon className="size-10 text-gray-700 light:text-gray-300 mb-4" />
            <p className="text-sm font-medium text-gray-400 light:text-gray-600">No apps yet</p>
            <p className="mt-1 text-sm text-gray-600 light:text-gray-400">Add your first app to start tracking its ASO performance.</p>
            <button
              onClick={focusGlobalSearch}
              className="mt-6 flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 transition-colors"
            >
              <PlusIcon className="size-4" />
              Add app
            </button>
          </div>
        ) : (
          <div className="rounded-2xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm">
            <div className="px-5 py-2.5 border-b border-white/[0.07] light:border-black/[0.08]">
              <p className="text-[10px] font-semibold tracking-widest text-gray-600 light:text-gray-400 uppercase">
                Followed Apps · {groups.length}
              </p>
            </div>

            {filtered.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-gray-600 light:text-gray-400">No apps match your filters.</div>
            ) : (
              <div className={`divide-y divide-white/[0.07] light:divide-black/[0.08] ${totalPages > 1 ? "" : "[&>*:last-child]:rounded-b-2xl"}`}>
                {pageGroups.map((group) => (
                  <AppRow
                    key={group.key}
                    group={group}
                    connected={connectedIds.has(group.primary.id)}
                    onRequestDelete={setPendingDelete}
                    onRequestRemoveCountry={(group, entry) => setPendingCountryRemoval({ group, entry })}
                  />
                ))}
              </div>
            )}

            {totalPages > 1 && (
              <div className="flex items-center justify-between px-5 py-3 border-t border-white/[0.07] light:border-black/[0.08] text-xs text-gray-500">
                <span>
                  {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, groups.length)} of {groups.length.toLocaleString()}
                </span>
                <div className="flex items-center gap-1">
                  <button onClick={() => setPage(0)} disabled={page === 0} className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30 disabled:cursor-default transition-colors">
                    <ChevronDoubleLeftIcon className="size-3.5" />
                  </button>
                  <button onClick={() => setPage((p) => p - 1)} disabled={page === 0} className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30 disabled:cursor-default transition-colors">
                    <ChevronLeftIcon className="size-3.5" />
                  </button>
                  <span className="px-2">{page + 1} / {totalPages}</span>
                  <button onClick={() => setPage((p) => p + 1)} disabled={page === totalPages - 1} className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30 disabled:cursor-default transition-colors">
                    <ChevronRightIcon className="size-3.5" />
                  </button>
                  <button onClick={() => setPage(totalPages - 1)} disabled={page === totalPages - 1} className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30 disabled:cursor-default transition-colors">
                    <ChevronDoubleRightIcon className="size-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
