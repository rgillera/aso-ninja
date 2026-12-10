import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/libs/supabase/server";
import { resolveAppId } from "@/libs/resolve-app";

// POST /api/ai-visibility/save
// Body: { prompts, workspaceId, appId?, bundleId?, storeId?, appName?, iconUrl?, store?, country? }
//
// A prompt can be added from a previewed, not yet followed app, so the app is
// resolved the same way as a keyword save (libs/resolve-app.ts).
export async function POST(request: NextRequest) {
  const body = await request.json();
  const { prompts, workspaceId, appId: clientAppId, bundleId, storeId, appName, iconUrl, store, country } = body as {
    prompts: string[];
    workspaceId: string;
    appId?: string;
    bundleId?: string;
    storeId?: string;
    appName?: string;
    iconUrl?: string;
    store?: string;
    country?: string;
  };

  if (!prompts?.length || !workspaceId) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const supabase = await createClient();

  // 1. Resolve appId (see libs/resolve-app.ts).
  const resolved = await resolveAppId(supabase, workspaceId, { appId: clientAppId, bundleId, storeId, appName, iconUrl, store, country });
  if (resolved.error) return NextResponse.json({ error: resolved.error }, { status: 403 });
  const appId = resolved.appId;

  // 2. Upsert prompt text
  const normalised = prompts.map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (!normalised.length) return NextResponse.json({ appId });

  const { data: promptRows, error: promptErr } = await supabase
    .from("ai_visibility_prompts")
    .upsert(
      normalised.map((prompt) => ({ workspace_id: workspaceId, prompt })),
      { onConflict: "workspace_id,prompt" }
    )
    .select("id, prompt");

  if (promptErr) return NextResponse.json({ error: promptErr.message }, { status: 403 });
  if (!promptRows?.length) return NextResponse.json({ appId });

  // 3. Link all prompts to the app
  if (appId) {
    await supabase
      .from("app_ai_visibility_prompts")
      .upsert(
        promptRows.map((p) => ({ app_id: appId!, prompt_id: p.id })),
        { onConflict: "app_id,prompt_id", ignoreDuplicates: true }
      );
  }

  // promptIds lets the client immediately trigger a first check for exactly
  // the prompts this request just tracked (see /api/ai-visibility/check),
  // instead of leaving a newly added prompt as "Not checked yet" until the
  // user notices and clicks Check again — there's no automatic recurring
  // re-check to fall back on (see
  // 20260922000001_drop_ai_visibility_refresh_cron.sql).
  return NextResponse.json({ appId, promptIds: promptRows.map((p) => p.id) });
}
