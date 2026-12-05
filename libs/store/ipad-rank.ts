import type { RawIosApp } from "@/libs/store/ios-search";

// No Next.js imports here on purpose: the store worker (worker/) bundles this
// file outside Next. Re-exported from libs/store/ipad-only.ts for existing callers.

// Writes ONLY the tracked app's row from an iPad search. Everyone else's
// position in it is an iPad rank, and storing those under store "ios" would
// overwrite the iPhone ranks other apps track for the same keyword/day. The
// tracked app itself never shows up in an iPhone search, so its row can't
// collide with one. Missing from the results → the same "checked, not found"
// marker (null position, insert-only) the live search path records.
export async function persistIpadRank(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  row: { term: string; country: string; storeId: string; appName: string; appIcon: string | null },
  apps: RawIosApp[]
): Promise<number | null> {
  const idx = apps.findIndex((a) => String(a.trackId) === row.storeId);
  const found = idx >= 0 ? apps[idx] : null;
  const base = {
    keyword: row.term.toLowerCase().trim(), store: "ios", country: row.country.toLowerCase(),
    recorded_on: new Date().toISOString().split("T")[0], app_id: row.storeId,
    app_name: found?.trackName || row.appName, app_icon: found?.artworkUrl || row.appIcon || "",
  };
  await supabase
    .from("keyword_rankings_history")
    .upsert({ ...base, position: found ? idx + 1 : null }, { onConflict: "keyword,store,country,recorded_on,app_id", ignoreDuplicates: !found });
  return found ? idx + 1 : null;
}
