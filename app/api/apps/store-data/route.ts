import { NextRequest, NextResponse } from "next/server";
import { extractIosSubtitle } from "@/libs/store/appstore";
import { playLang } from "@/libs/store/play-language";
import { appleFetch } from "@/libs/store/apple-search";

// Client-fetchable subset of what app/dashboard/apps/[id]/preview/page.tsx's
// fetchItunesData/fetchGooglePlayData compute server-side — just subtitle +
// description, needed to seed the Keyword Simulator's "current" values for
// apps that don't (yet) have an `apps` table row, so it works the same for a
// followed app or one still being previewed.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

async function fetchIosAppPage(storeId: string, country: string): Promise<string | null> {
  try {
    const res = await appleFetch(`https://apps.apple.com/${country.toLowerCase()}/app/id${storeId}`, { headers: { "User-Agent": UA } });
    return await res.text();
  } catch { return null; }
}

async function fetchIosSubtitleAndDescription(storeId: string, country: string): Promise<{ subtitle: string; description: string } | null> {
  try {
    const [apiRes, html] = await Promise.all([
      appleFetch(`https://itunes.apple.com/lookup?id=${storeId}&country=${country}`),
      fetchIosAppPage(storeId, country),
    ]);
    const json = await apiRes.json();
    const r = json.results?.[0];
    if (!r) return null;
    return {
      subtitle: html ? extractIosSubtitle(html, r.trackName ?? "", storeId) : "",
      description: (r.description ?? "") as string,
    };
  } catch { return null; }
}

function decodeHtmlEntities(s: string) {
  return s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
}

async function fetchAndroidSubtitleAndDescription(packageId: string, country: string): Promise<{ subtitle: string; description: string; ratingCount: number | null } | null> {
  try {
    const gplay = await import("google-play-scraper");
    const api = gplay.default ?? gplay;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r: any = await (api as any).app({ appId: packageId, country: country.toLowerCase(), lang: playLang(country) });
    return {
      subtitle: decodeHtmlEntities(r.summary ?? ""),
      description: r.description ?? "",
      // The Keyword Inspector's Ratings pill needs it when the app isn't in
      // the search results (those carry their own count).
      ratingCount: typeof r.ratings === "number" ? r.ratings : null,
    };
  } catch { return null; }
}

// GET /api/apps/store-data?store=ios|android&storeId=&bundleId=&country=
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const store = searchParams.get("store");
  const storeId = searchParams.get("storeId") ?? "";
  const bundleId = searchParams.get("bundleId") ?? "";
  const country = (searchParams.get("country") ?? "US").toUpperCase();

  if (store === "ios" && storeId) {
    const data = await fetchIosSubtitleAndDescription(storeId, country);
    return NextResponse.json(data ?? { subtitle: "", description: "" });
  }
  if (store === "android" && bundleId) {
    const data = await fetchAndroidSubtitleAndDescription(bundleId, country);
    return NextResponse.json(data ?? { subtitle: "", description: "" });
  }
  return NextResponse.json({ subtitle: "", description: "" });
}
