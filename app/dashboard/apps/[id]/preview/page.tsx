import { redirect } from "next/navigation";
import { createClient } from "@/libs/supabase/server";
import AppPagePreview from "@/features/aso/metadata/preview/AppPagePreview";
import type { App } from "@/libs/contracts";
import { extractIosSubtitle, extractIosScreenshots } from "@/libs/store/appstore";
import { playLang } from "@/libs/store/play-language";
import { appleFetch, fetchAppStoreHtml } from "@/libs/store/apple-search";
import { decodeHtmlEntities } from "@/libs/html-entities";

type PageProps = { params: Promise<{ id: string }> };

async function fetchItunesData(storeId: string, country: string) {
  try {
    const [apiRes, html] = await Promise.all([
      appleFetch(`https://itunes.apple.com/lookup?id=${storeId}&country=${country}`),
      fetchAppStoreHtml(storeId, country),
    ]);
    const json = await apiRes.json();
    const r = json.results?.[0];
    if (!r) return null;
    return {
      screenshotUrls: html ? extractIosScreenshots(html) : [],
      subtitle: html ? extractIosSubtitle(html, r.trackName ?? "", storeId) : "",
      description: (r.description ?? "") as string,
      releaseNotes: (r.releaseNotes ?? "") as string,
      rating: r.averageUserRating as number | undefined,
      ratingCount: r.userRatingCount as number | undefined,
      primaryGenreName: (r.primaryGenreName ?? "") as string,
      contentAdvisoryRating: (r.contentAdvisoryRating ?? "") as string,
    };
  } catch { return null; }
}

// ─── Android ─────────────────────────────────────────────────────────────────

async function fetchGooglePlayData(packageId: string, country: string) {
  try {
    const gplay = await import("google-play-scraper");
    const api = gplay.default ?? gplay;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await (api as any).app({ appId: packageId, country: country.toLowerCase(), lang: playLang(country) });

    return {
      screenshotUrls: (r.screenshots ?? []).slice(0, 7).map((url: string) => `${url}=w390-h844-rw`),
      subtitle: decodeHtmlEntities(r.summary ?? ""),
      description: r.description ?? "",
      releaseNotes: r.recentChanges ? decodeHtmlEntities(r.recentChanges.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")) : "",
      rating: r.score as number | undefined,
      ratingCount: r.ratings as number | undefined,
      primaryGenreName: r.genre ?? "",
      contentAdvisoryRating: r.contentRating ?? "3+",
    };
  } catch { return null; }
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default async function Page({ params }: PageProps) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: app, error } = await supabase.from("apps").select("*").eq("id", id).single();

  if (error || !app) {
    const { data: fallbackApp } = await supabase
      .from("apps")
      .select("id")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fallbackApp?.id) redirect(`/dashboard/apps/${fallbackApp.id}/report`);
    redirect("/dashboard");
  }

  const packageId = app.bundle_id;
  const country = app.country ?? "US";

  const [{ data: allApps }, storeData] = await Promise.all([
    supabase.from("apps").select("*").eq("workspace_id", app.workspace_id).order("created_at", { ascending: false }),
    app.store === "ios" && app.store_id
      ? fetchItunesData(app.store_id, country)
      : app.store === "android" && packageId
        ? fetchGooglePlayData(packageId, country)
        : Promise.resolve(null),
  ]);

  return (
    <AppPagePreview
      app={app as App}
      allApps={(allApps ?? []) as App[]}
      storeData={storeData}
    />
  );
}
