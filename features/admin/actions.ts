"use server";

import { createRealUserClient } from "@/libs/supabase/server";
import { cookies } from "next/headers";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { IMPERSONATION_COOKIE, type Impersonation } from "@/libs/admin/impersonation";
import { createAdminClient } from "@/libs/supabase/admin";
import { isSuperAdminEmail } from "@/libs/admin/is-super-admin";
import { refreshKeyword } from "@/libs/jobs/refresh-keyword";
import { fetchAllRows } from "@/libs/supabase/fetch-all";
import type { OutreachProgress, OutreachStep } from "@/features/admin/outreach";
import { isBundleOffer } from "@/libs/stripe/bundles";
import { BUNDLE_LINK_DURATIONS, createBundleLinkToken, type BundleLinkDuration } from "@/libs/stripe/bundle-link";

// Every exported action here is reachable directly as its own server
// endpoint regardless of which page rendered the button that calls it — the
// /admin/* pages' notFound() gate does not protect this file on its own.
async function requireSuperAdmin() {
  const supabase = await createRealUserClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !isSuperAdminEmail(user.email)) throw new Error("Not authorized");
  return user;
}

export type KeywordRefreshGroup = {
  term: string;
  store: "ios" | "android";
  // Same casing as apps.country (uppercase, e.g. "US") — refreshKeywordAction
  // lowercases it where the store APIs / history tables expect that instead.
  country: string;
  workspaceNames: string[];
  appNames: string[];
};

// Cross-workspace lookup — a keyword's term isn't unique across workspaces,
// and rankings/volume are only meaningful per (term, store, country), so
// results are grouped on that triple rather than listed per keyword row.
export async function searchKeywordsAction(query: string): Promise<KeywordRefreshGroup[]> {
  await requireSuperAdmin();

  const q = query.trim();
  if (q.length < 2) return [];

  const admin = createAdminClient();

  const { data: keywordRows } = await admin
    .from("keywords")
    .select("id, term, workspaces(name)")
    .ilike("term", `%${q}%`)
    .order("term", { ascending: true })
    .limit(30);

  if (!keywordRows?.length) return [];

  const keywordIds = keywordRows.map((k) => k.id);
  const { data: links } = await admin
    .from("app_keywords")
    .select("keyword_id, apps(name, store, country)")
    .in("keyword_id", keywordIds);

  const groups = new Map<string, KeywordRefreshGroup>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of keywordRows as any[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rowLinks = ((links ?? []) as any[]).filter((l) => l.keyword_id === row.id);
    const workspaceName = row.workspaces?.name ?? "Unknown workspace";

    for (const link of rowLinks) {
      const app = link.apps as { name: string; store: string; country: string | null } | null;
      // A keyword with no linked app has no store/country to refresh against.
      if (!app?.country) continue;

      const key = `${row.term}|${app.store}|${app.country}`;
      const existing = groups.get(key);
      if (existing) {
        if (!existing.workspaceNames.includes(workspaceName)) existing.workspaceNames.push(workspaceName);
        if (!existing.appNames.includes(app.name)) existing.appNames.push(app.name);
      } else {
        groups.set(key, {
          term: row.term,
          store: app.store as "ios" | "android",
          country: app.country,
          workspaceNames: [workspaceName],
          appNames: [app.name],
        });
      }
    }
  }

  return [...groups.values()].sort((a, b) => a.term.localeCompare(b.term));
}

export type AppRefreshGroup = {
  // Same listing tracked by several workspaces is one group: rankings/volume
  // are shared per (term, store, country), so refreshing it once covers all.
  key: string;
  name: string;
  iconUrl: string | null;
  store: "ios" | "android";
  country: string;
  workspaceNames: string[];
  // Distinct active terms across every workspace tracking this listing.
  terms: string[];
};

// Lookup for the "by app" mode: finds tracked apps by name (optionally
// narrowed to a store/country) and returns the terms each one tracks, so the
// page can run refreshKeywordAction over them one at a time.
export async function searchAppsAction(query: string, store: "ios" | "android" | "all", country: string): Promise<AppRefreshGroup[]> {
  await requireSuperAdmin();

  const q = query.trim();
  if (q.length < 2) return [];

  const admin = createAdminClient();

  let appsQuery = admin
    .from("apps")
    .select("id, name, store, country, store_id, icon_url, workspaces(name)")
    .ilike("name", `%${q}%`)
    .not("country", "is", null)
    .order("name", { ascending: true })
    .limit(50);
  if (store !== "all") appsQuery = appsQuery.eq("store", store);
  if (country !== "all") appsQuery = appsQuery.eq("country", country.toUpperCase());

  const { data: appRows } = await appsQuery;
  if (!appRows?.length) return [];

  const appIds = appRows.map((a) => a.id);
  const { data: links } = await fetchAllRows<{ app_id: string; keywords: { term: string } | null }>((from, to) =>
    admin
      .from("app_keywords")
      .select("app_id, keywords!inner(term, status)")
      .in("app_id", appIds)
      .eq("keywords.status", "active")
      .order("id")
      .range(from, to) as unknown as PromiseLike<{ data: { app_id: string; keywords: { term: string } | null }[] | null; error: { message: string } | null }>
  );

  const termsByApp = new Map<string, string[]>();
  for (const link of links) {
    if (!link.keywords?.term) continue;
    const list = termsByApp.get(link.app_id) ?? [];
    list.push(link.keywords.term);
    termsByApp.set(link.app_id, list);
  }

  const groups = new Map<string, AppRefreshGroup & { termSet: Set<string> }>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const app of appRows as any[]) {
    const key = `${app.store}|${app.country}|${app.store_id || app.name}`;
    const workspaceName = app.workspaces?.name ?? "Unknown workspace";
    const group: AppRefreshGroup & { termSet: Set<string> } = groups.get(key) ?? {
      key, name: app.name, iconUrl: app.icon_url ?? null, store: app.store, country: app.country,
      workspaceNames: [], terms: [], termSet: new Set<string>(),
    };
    if (!group.workspaceNames.includes(workspaceName)) group.workspaceNames.push(workspaceName);
    for (const term of termsByApp.get(app.id) ?? []) group.termSet.add(term.toLowerCase().trim());
    groups.set(key, group);
  }

  return [...groups.values()]
    .map(({ termSet, ...g }) => ({ ...g, terms: [...termSet].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.store.localeCompare(b.store) || a.country.localeCompare(b.country));
}

export type RefreshResult =
  | { ok: true; resultsCount: number; recordedOn: string; volume: number }
  | { ok: false; error: string; rateLimited?: boolean };

// Forces a fresh live rank + volume check for one (term, store, country),
// whatever the daily queue says: the store worker's own refreshKeyword, so
// it writes exactly what the daily run writes (history, Beatable spots, every
// tracking app's keyword_metrics row, failure backoff). fresh skips the
// cached volume score; Apple calls go through the workers like any other
// Vercel-side search. No rank-change push for a manual refresh: the changes
// it collects are dropped.
export async function refreshKeywordAction(term: string, store: "ios" | "android", country: string): Promise<RefreshResult> {
  await requireSuperAdmin();

  // History tables and the store APIs use lowercase countries; apps.country
  // is uppercase (see KeywordRefreshGroup.country). refreshKeyword handles both.
  const job = { term: term.toLowerCase().trim(), store, country: country.toLowerCase() };
  const done: { results?: number; volume?: number } = {};
  const outcome = await refreshKeyword(createAdminClient(), job, [], {
    fresh: true, viaWorkers: true, onDone: (r) => Object.assign(done, r),
  });

  if (outcome === "rate_limited") return { ok: false, error: "Apple rate-limited this request. Try again in a minute.", rateLimited: true };
  const { results, volume } = done;
  if (outcome === "failed" || results === undefined || volume === undefined) {
    return { ok: false, error: store === "ios" ? "iTunes search failed." : "Google Play search failed." };
  }
  return { ok: true, resultsCount: results, recordedOn: new Date().toISOString().split("T")[0], volume };
}

// Starts a read-only "view as" session for userId (see
// libs/admin/impersonation.ts). Mints a real session for the target via a
// magic link the admin API generates and verifies on the spot (no email is
// sent), but only its access token is kept, in a separate cookie: the
// admin's own session is untouched and comes back the moment it's cleared.
// GoTrue records that as a sign-in, so the target's last_sign_in_at is
// rewound afterwards (admin_restore_last_sign_in).
export async function startImpersonationAction(userId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await requireSuperAdmin();
  if (userId === me.id) return { ok: false, error: "That's your own account." };

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data.user) return { ok: false, error: error?.message ?? "User not found." };

  const target = data.user;
  if (!target.email) return { ok: false, error: "This account has no email to sign in with." };
  if (isSuperAdminEmail(target.email)) return { ok: false, error: "Super admin accounts can't be viewed as." };
  // Verifying a magic link confirms the email as a side effect — don't
  // quietly confirm an account its owner never verified.
  if (!target.email_confirmed_at) return { ok: false, error: "This account hasn't confirmed its email yet." };

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: target.email });
  if (linkErr || !link.properties?.hashed_token) return { ok: false, error: linkErr?.message ?? "Could not create a session." };

  const anon = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: verified, error: verifyErr } = await anon.auth.verifyOtp({
    type: "magiclink",
    token_hash: link.properties.hashed_token,
  });
  const session = verified.session;
  if (verifyErr || !session?.expires_at) return { ok: false, error: verifyErr?.message ?? "Could not create a session." };

  // Verifying the link counted as a sign-in for the target — put their real
  // last_sign_in_at back so the Users table doesn't show the admin's visit.
  // Read the value back from auth.users rather than trusting the verify
  // response's copy: the function only rewinds on an exact match, and the
  // response's timestamp isn't guaranteed to carry the same precision as
  // what Postgres stored (a mismatch silently updated nothing).
  const { data: bumped } = await admin.auth.admin.getUserById(target.id);
  const bumpedAt = bumped.user?.last_sign_in_at;
  if (bumpedAt && bumpedAt !== target.last_sign_in_at) {
    const { error: restoreErr } = await admin.rpc("admin_restore_last_sign_in", {
      p_user_id: target.id,
      p_expected: bumpedAt,
      p_previous: target.last_sign_in_at ?? null,
    });
    if (restoreErr) console.error("[admin] could not restore last_sign_in_at", restoreErr);
  }

  const payload: Impersonation = {
    adminId: me.id,
    targetId: target.id,
    targetEmail: target.email,
    accessToken: session.access_token,
    expiresAt: session.expires_at,
  };

  const cookieStore = await cookies();
  cookieStore.set(IMPERSONATION_COOKIE, JSON.stringify(payload), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(session.expires_at * 1000),
  });

  console.info(`[admin] ${me.email} started view-only session as ${target.email}`);
  return { ok: true };
}

// Not gated on requireSuperAdmin: ending a view-only session should always
// work, including after the admin's own session has lapsed.
export async function stopImpersonationAction(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(IMPERSONATION_COOKIE);
}

// ── Quick audit ───────────────────────────────────────────────────────────────

type QuickAuditResult = import("@/libs/admin/quick-audit").QuickAuditResult;

export type QuickAuditRecord = {
  id: string;
  url: string;
  createdAt: string;
  result: QuickAuditResult;
  selected: string[];
  followupResult: QuickAuditResult | null;
  followupSelected: string[];
  firstName: string;
  calendly: string;
};

export type QuickAuditSummary = {
  id: string;
  appName: string;
  // The store link the audit was run on.
  url: string;
  store: "ios" | "android";
  country: string;
  createdAt: string;
  hasFollowup: boolean;
};

export type QuickAuditActionResult =
  | { ok: true; record: QuickAuditRecord }
  | { ok: false; error: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toRecord(row: any): QuickAuditRecord {
  return {
    id: row.id, url: row.url, createdAt: row.created_at, result: row.result,
    selected: row.selected ?? [], followupResult: row.followup_result ?? null, followupSelected: row.followup_selected ?? [], firstName: row.first_name ?? "", calendly: row.calendly ?? "",
  };
}

// Live store reads + the Keyword Inspector's keyword checks for a
// cold-outreach audit (see libs/admin/quick-audit.ts), saved to history.
export async function runQuickAuditAction(url: string, country?: string, full = false): Promise<QuickAuditActionResult> {
  const user = await requireSuperAdmin();
  const { parseAppInput, runQuickAudit } = await import("@/libs/admin/quick-audit");
  const input = parseAppInput(url, country);
  if (!input) return { ok: false, error: "Paste an App Store or Google Play URL (or an app id / package name)." };
  const admin = createAdminClient();
  let result: QuickAuditResult;
  try {
    result = await runQuickAudit(admin, input, { full });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Audit failed." };
  }
  const { data, error } = await admin.from("quick_audits").insert({
    created_by: user.id, url: url.trim(), store: result.store, store_id: result.storeId,
    country: result.country, app_name: result.appName, result, selected: result.defaultSelection,
  }).select("*").single();
  // History is a convenience: a failed save still returns the audit.
  if (error || !data) {
    return { ok: true, record: { id: "", url: url.trim(), createdAt: new Date().toISOString(), result, selected: result.defaultSelection, followupResult: null, followupSelected: [], firstName: "", calendly: "" } };
  }
  return { ok: true, record: toRecord(data) };
}

// Newest 100, or with `query` the newest 100 whose app name matches it.
export async function listQuickAuditsAction(query = ""): Promise<QuickAuditSummary[]> {
  await requireSuperAdmin();
  let q = createAdminClient()
    .from("quick_audits")
    .select("id, url, app_name, store, country, created_at, followup_selected")
    .order("created_at", { ascending: false })
    .limit(100);
  // ILIKE wildcards in the search itself match literally.
  const term = query.trim().slice(0, 100).replace(/[\\%_]/g, (c) => `\\${c}`);
  if (term) q = q.ilike("app_name", `%${term}%`);
  const { data } = await q;
  return (data ?? []).map((r) => ({
    id: r.id, appName: r.app_name, url: r.url, store: r.store, country: r.country, createdAt: r.created_at,
    hasFollowup: (r.followup_selected ?? []).length > 0,
  }));
}

export async function getQuickAuditAction(id: string): Promise<QuickAuditRecord | null> {
  await requireSuperAdmin();
  const { data } = await createAdminClient().from("quick_audits").select("*").eq("id", id).maybeSingle();
  return data ? toRecord(data) : null;
}

// Saves the picks + name + link behind the email, so history rebuilds the
// exact email that was copied.
export async function saveQuickAuditEmailAction(id: string, selected: string[], firstName: string, calendly: string): Promise<void> {
  await requireSuperAdmin();
  if (!id) return;
  await createAdminClient().from("quick_audits")
    .update({ selected: selected.slice(0, 3), first_name: firstName.slice(0, 100), calendly: calendly.slice(0, 500), updated_at: new Date().toISOString() })
    .eq("id", id);
}

// The one final follow-up: a fresh full audit of the same app and store
// country that leaves out every keyword and finding the first email carried,
// so the follow-up brings new suggestions only.
export async function runQuickAuditFollowupAction(id: string): Promise<QuickAuditActionResult> {
  await requireSuperAdmin();
  const admin = createAdminClient();
  const { data: row } = await admin.from("quick_audits").select("*").eq("id", id).maybeSingle();
  if (!row) return { ok: false, error: "That audit couldn't be loaded." };
  const first: QuickAuditResult = row.result;
  const sentIds: string[] = row.selected ?? [];
  const sent = first.findings.filter((f) => sentIds.includes(f.id));
  const { runQuickAudit, exclusionFrom } = await import("@/libs/admin/quick-audit");
  let result: QuickAuditResult;
  try {
    result = await runQuickAudit(admin, { store: row.store, storeId: row.store_id, country: row.country }, { full: true, exclude: exclusionFrom(sent) });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Follow-up audit failed." };
  }
  const { data, error } = await admin.from("quick_audits")
    .update({ followup_result: result, followup_selected: result.defaultSelection, updated_at: new Date().toISOString() })
    .eq("id", id).select("*").single();
  if (error || !data) {
    return { ok: true, record: { ...toRecord(row), followupResult: result, followupSelected: result.defaultSelection } };
  }
  return { ok: true, record: toRecord(data) };
}

// The picks behind the one final follow-up email.
export async function saveQuickAuditFollowupAction(id: string, followupSelected: string[]): Promise<void> {
  await requireSuperAdmin();
  if (!id) return;
  await createAdminClient().from("quick_audits")
    .update({ followup_selected: followupSelected.slice(0, 3), updated_at: new Date().toISOString() })
    .eq("id", id);
}

// Admin → Bundle Links: a link to send one buyer on a sales call
// (appaso.io/buy/<token>, libs/stripe/bundle-link.ts). Each visit opens a
// fresh Stripe checkout until the link expires, 24 hours or 7 days from now.
// With an email, checkout is locked to it, so the plan lands on the account
// the buyer was told about. Nothing is made in Stripe until it's opened.
export async function createBundleLinkAction(
  offer: string,
  email: string,
  duration: string
): Promise<{ ok: true; url: string; expiresAt: string } | { ok: false; error: string }> {
  await requireSuperAdmin();
  if (!isBundleOffer(offer)) return { ok: false, error: "Unknown bundle." };
  if (!(duration in BUNDLE_LINK_DURATIONS)) return { ok: false, error: "Unknown link length." };
  const buyerEmail = email.trim().toLowerCase();
  if (buyerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)) return { ok: false, error: "That email doesn't look right." };

  const { token, expiresAt } = createBundleLinkToken(offer, buyerEmail, duration as BundleLinkDuration);
  return { ok: true, url: `${process.env.NEXT_PUBLIC_SITE_URL}/buy/${token}`, expiresAt: new Date(expiresAt * 1000).toISOString() };
}

const OUTREACH_COLUMNS: Record<OutreachStep, "emailed_at" | "followed_up_at" | "replied_at"> = {
  emailed: "emailed_at",
  followed_up: "followed_up_at",
  replied: "replied_at",
};

// Marks (or, with done = false, clears) one step of the free-audit emails sent
// by hand from Super Admin → Audit Outreach.
export async function markOutreachAction(
  userId: string, step: OutreachStep, done: boolean,
): Promise<{ ok: true; progress: OutreachProgress } | { ok: false; error: string }> {
  await requireSuperAdmin();
  if (!Object.hasOwn(OUTREACH_COLUMNS, step)) return { ok: false, error: "Unknown step." };
  const now = new Date().toISOString();
  const { data, error } = await createAdminClient()
    .from("free_audit_outreach")
    .upsert({ user_id: userId, [OUTREACH_COLUMNS[step]]: done ? now : null, updated_at: now })
    .select("emailed_at, followed_up_at, replied_at")
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "Couldn't save." };
  return { ok: true, progress: { emailedAt: data.emailed_at, followedUpAt: data.followed_up_at, repliedAt: data.replied_at } };
}

export type AdminUserApp = {
  id: string;
  name: string;
  store: "ios" | "android";
  storeId: string;
  bundleId: string;
  country: string | null;
  iconUrl: string | null;
  frozen: boolean;
  createdAt: string;
  competitors: string[];
  // Best rank first; unranked (or not checked yet) last.
  keywords: { id: string; term: string; rank: number | null; volume: number | null; difficulty: number | null }[];
};

export type AdminUserDetails = {
  apps: AdminUserApp[];
  // Their free-audit emails (Super Admin → Audit Outreach); null if none.
  outreach: OutreachProgress | null;
};

// The Users page's details pane: the apps in every workspace this user owns,
// with the keywords and competitors on each.
export async function getUserDetailsAction(userId: string): Promise<AdminUserDetails> {
  await requireSuperAdmin();
  const admin = createAdminClient();

  const [{ data: owned, error: ownedErr }, { data: sent }] = await Promise.all([
    admin.from("workspace_members").select("workspace_id").eq("user_id", userId).eq("role", "owner"),
    admin.from("free_audit_outreach").select("emailed_at, followed_up_at, replied_at").eq("user_id", userId).maybeSingle(),
  ]);
  if (ownedErr) throw ownedErr;
  const outreach = sent ? { emailedAt: sent.emailed_at, followedUpAt: sent.followed_up_at, repliedAt: sent.replied_at } : null;

  const workspaceIds = (owned ?? []).map((w) => w.workspace_id);
  if (!workspaceIds.length) return { apps: [], outreach };

  const { data: apps, error: appsErr } = await admin
    .from("apps")
    .select("id, name, store, store_id, bundle_id, country, icon_url, status, created_at")
    .in("workspace_id", workspaceIds)
    .order("created_at", { ascending: true });
  if (appsErr) throw appsErr;
  if (!apps?.length) return { apps: [], outreach };

  const appIds = apps.map((a) => a.id);
  type Link = { app_id: string; keyword_id: string; keywords: { term: string } };
  type Metric = { app_id: string; keyword_id: string; rank: number | null; volume: number | null; diff: number | null };
  const [links, metrics, competitors] = await Promise.all([
    fetchAllRows<Link>((from, to) =>
      admin.from("app_keywords").select("app_id, keyword_id, keywords!inner(term)")
        .in("app_id", appIds).order("app_id").order("keyword_id").range(from, to).overrideTypes<Link[], { merge: false }>()
    ),
    fetchAllRows<Metric>((from, to) =>
      admin.from("keyword_metrics").select("app_id, keyword_id, rank, volume, diff")
        .in("app_id", appIds).order("app_id").order("keyword_id").range(from, to)
    ),
    fetchAllRows<{ app_id: string; name: string }>((from, to) =>
      admin.from("app_competitors").select("app_id, name").in("app_id", appIds).order("id").range(from, to)
    ),
  ]);
  for (const { error } of [links, metrics, competitors]) if (error) throw error;

  const metricByKey = new Map(metrics.data.map((m) => [`${m.app_id}:${m.keyword_id}`, m]));
  const keywordsByApp = new Map<string, AdminUserApp["keywords"]>();
  for (const l of links.data) {
    const m = metricByKey.get(`${l.app_id}:${l.keyword_id}`);
    const list = keywordsByApp.get(l.app_id) ?? [];
    list.push({ id: l.keyword_id, term: l.keywords.term, rank: m?.rank ?? null, volume: m?.volume ?? null, difficulty: m?.diff ?? null });
    keywordsByApp.set(l.app_id, list);
  }
  for (const list of keywordsByApp.values()) {
    list.sort((a, b) => (a.rank ?? Infinity) === (b.rank ?? Infinity) ? (b.volume ?? 0) - (a.volume ?? 0) : (a.rank ?? Infinity) - (b.rank ?? Infinity));
  }

  return {
    outreach,
    apps: apps.map((a) => ({
      id: a.id, name: a.name, store: a.store, storeId: a.store_id, bundleId: a.bundle_id, country: a.country,
      iconUrl: a.icon_url, frozen: a.status === "frozen", createdAt: a.created_at,
      competitors: competitors.data.filter((c) => c.app_id === a.id).map((c) => c.name),
      keywords: keywordsByApp.get(a.id) ?? [],
    })),
  };
}
