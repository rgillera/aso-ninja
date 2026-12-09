import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/libs/supabase/server";
import { normalizeTerm } from "@/libs/keyword-term";
import { getWorkspacePlanState } from "@/features/subscription/actions";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { KEYWORD_LIST_COLORS, type KeywordList, type KeywordListColor } from "@/features/aso/keywords/lists/types";

// Keyword lists: named groups of an app's tracked keywords. See
// supabase/migrations/20261209000001_keyword_lists.sql.
//
// GET    /api/keywords/lists?appId=...  (or workspaceId, bundleId, store, country)
// POST   { app, name, color?, terms? }            create (terms: optional starting keywords)
// PATCH  { listId, name?, color?, addTerms?, removeTerms? }
// DELETE { listId }
//
// Pro and up (Pro, Pro+, Enterprise, and the signup Pro trial). Below that
// GET returns no lists and every write is refused; existing lists are kept,
// so they come back on upgrade.

type Supabase = Awaited<ReturnType<typeof createClient>>;

type AppRef = { appId?: string; workspaceId?: string; bundleId?: string; store?: string; country?: string };

const MAX_NAME = 60;

const LOCKED_ERROR = "Keyword lists are available on Pro and above.";

async function hasListsAccess(workspaceId: string): Promise<boolean> {
  const planState = await getWorkspacePlanState(workspaceId);
  const planSlug = planState && !("error" in planState) ? planState.plan.slug : "free";
  return isPlanAtLeast(planSlug, "pro");
}

const locked = () => NextResponse.json({ error: LOCKED_ERROR, locked: true }, { status: 403 });

// Lists only exist for an app that already has a row (it gets one the first
// time a keyword is tracked), so this never creates one.
async function resolveApp(supabase: Supabase, ref: AppRef): Promise<{ id: string; workspaceId: string } | null> {
  let query = supabase.from("apps").select("id, workspace_id");
  if (ref.appId) query = query.eq("id", ref.appId);
  else if (ref.workspaceId && ref.bundleId && ref.store) {
    query = query
      .eq("workspace_id", ref.workspaceId)
      .eq("store", ref.store)
      .eq("bundle_id", ref.bundleId)
      .eq("country", (ref.country ?? "us").toUpperCase());
  } else return null;
  const { data } = await query.maybeSingle();
  return data ? { id: data.id, workspaceId: data.workspace_id } : null;
}

async function listWithApp(supabase: Supabase, listId: string) {
  const { data } = await supabase
    .from("keyword_lists")
    .select("id, app_id, apps!inner(workspace_id)")
    .eq("id", listId)
    .maybeSingle();
  if (!data) return null;
  const app = Array.isArray(data.apps) ? data.apps[0] : data.apps;
  return { id: data.id as string, appId: data.app_id as string, workspaceId: (app as { workspace_id: string }).workspace_id };
}

// Only keywords this app actually tracks can go into its lists.
async function trackedKeywordIds(supabase: Supabase, appId: string, workspaceId: string, terms: string[]): Promise<string[]> {
  const normalised = [...new Set(terms.map(normalizeTerm).filter(Boolean))];
  if (!normalised.length) return [];
  const ids: string[] = [];
  for (let i = 0; i < normalised.length; i += 200) {
    const { data } = await supabase
      .from("keywords")
      .select("id, app_keywords!inner(app_id)")
      .eq("workspace_id", workspaceId)
      .eq("app_keywords.app_id", appId)
      .in("term", normalised.slice(i, i + 200));
    for (const row of data ?? []) ids.push(row.id);
  }
  return ids;
}

function cleanName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const trimmed = name.trim().slice(0, MAX_NAME);
  return trimmed || null;
}

function cleanColor(color: unknown): KeywordListColor | null {
  return KEYWORD_LIST_COLORS.includes(color as KeywordListColor) ? (color as KeywordListColor) : null;
}

export async function GET(request: NextRequest) {
  const sp = new URL(request.url).searchParams;
  const supabase = await createClient();
  const app = await resolveApp(supabase, {
    appId: sp.get("appId") ?? undefined,
    workspaceId: sp.get("workspaceId") ?? undefined,
    bundleId: sp.get("bundleId") ?? undefined,
    store: sp.get("store") ?? undefined,
    country: sp.get("country") ?? undefined,
  });
  if (!app) return NextResponse.json({ appId: null, lists: [] });
  if (!(await hasListsAccess(app.workspaceId))) return NextResponse.json({ appId: app.id, lists: [], locked: true });

  const { data, error } = await supabase
    .from("keyword_lists")
    .select("id, name, color, keyword_list_items(keywords(term))")
    .eq("app_id", app.id)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ appId: app.id, lists: [] }, { status: 500 });

  const lists: KeywordList[] = (data ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    color: cleanColor(l.color) ?? "indigo",
    terms: (l.keyword_list_items ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((i: any) => (Array.isArray(i.keywords) ? i.keywords[0]?.term : i.keywords?.term) as string | undefined)
      .filter((t): t is string => !!t),
  }));
  return NextResponse.json({ appId: app.id, lists });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as { app?: AppRef; name?: string; color?: string; terms?: string[] };
  const name = cleanName(body.name);
  if (!name) return NextResponse.json({ error: "Give the list a name." }, { status: 400 });

  const supabase = await createClient();
  const app = body.app ? await resolveApp(supabase, body.app) : null;
  if (!app) return NextResponse.json({ error: "Track a keyword for this app first." }, { status: 400 });
  if (!(await hasListsAccess(app.workspaceId))) return locked();

  const { data: list, error } = await supabase
    .from("keyword_lists")
    .insert({ app_id: app.id, name, color: cleanColor(body.color) ?? "indigo" })
    .select("id, name, color")
    .single();
  if (error || !list) return NextResponse.json({ error: "Couldn't create the list." }, { status: 500 });

  let terms: string[] = [];
  if (body.terms?.length) {
    const ids = await trackedKeywordIds(supabase, app.id, app.workspaceId, body.terms);
    if (ids.length) {
      await supabase.from("keyword_list_items").insert(ids.map((keyword_id) => ({ list_id: list.id, keyword_id })));
      terms = [...new Set(body.terms.map(normalizeTerm).filter(Boolean))];
    }
  }

  return NextResponse.json({ list: { id: list.id, name: list.name, color: list.color, terms } satisfies KeywordList });
}

export async function PATCH(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as {
    listId?: string; name?: string; color?: string; addTerms?: string[]; removeTerms?: string[];
  };
  if (!body.listId) return NextResponse.json({ error: "Missing list." }, { status: 400 });

  const supabase = await createClient();
  const list = await listWithApp(supabase, body.listId);
  if (!list) return NextResponse.json({ error: "List not found." }, { status: 404 });
  if (!(await hasListsAccess(list.workspaceId))) return locked();

  const update: { name?: string; color?: string } = {};
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return NextResponse.json({ error: "Give the list a name." }, { status: 400 });
    update.name = name;
  }
  if (body.color !== undefined) {
    const color = cleanColor(body.color);
    if (color) update.color = color;
  }
  if (Object.keys(update).length) {
    const { error } = await supabase.from("keyword_lists").update(update).eq("id", list.id);
    if (error) return NextResponse.json({ error: "Couldn't update the list." }, { status: 500 });
  }

  if (body.addTerms?.length) {
    const ids = await trackedKeywordIds(supabase, list.appId, list.workspaceId, body.addTerms);
    if (ids.length) {
      const { error } = await supabase
        .from("keyword_list_items")
        .upsert(ids.map((keyword_id) => ({ list_id: list.id, keyword_id })), { onConflict: "list_id,keyword_id", ignoreDuplicates: true });
      if (error) return NextResponse.json({ error: "Couldn't add to the list." }, { status: 500 });
    }
  }

  if (body.removeTerms?.length) {
    const normalised = [...new Set(body.removeTerms.map(normalizeTerm).filter(Boolean))];
    const { data: rows } = await supabase
      .from("keywords")
      .select("id")
      .eq("workspace_id", list.workspaceId)
      .in("term", normalised);
    const ids = (rows ?? []).map((r) => r.id);
    if (ids.length) {
      await supabase.from("keyword_list_items").delete().eq("list_id", list.id).in("keyword_id", ids);
    }
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as { listId?: string };
  if (!body.listId) return NextResponse.json({ error: "Missing list." }, { status: 400 });
  const supabase = await createClient();
  const list = await listWithApp(supabase, body.listId);
  if (!list) return NextResponse.json({ ok: true });
  if (!(await hasListsAccess(list.workspaceId))) return locked();
  const { error } = await supabase.from("keyword_lists").delete().eq("id", body.listId);
  if (error) return NextResponse.json({ error: "Couldn't delete the list." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
