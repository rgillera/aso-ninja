import { PLANS } from "@/features/subscription/plans";
import { BUNDLES, type BundleOffer, type BundlePlan } from "@/libs/stripe/bundles";

// The follow-up email for a bundle link, made on Admin → Bundle Links and
// pasted into the user's own email. Edit the wording here. Prices come from
// BUNDLES and PLANS so they never drift from what checkout charges.

const HIGHLIGHTS: Record<BundlePlan, string> = {
  pro: "1,000 keywords with daily rank tracking and relevancy and opportunity scoring, unlimited apps and countries, 5 competitors per app, the Keyword Inspector with estimated searches, impressions and downloads, AI keyword suggestions, and 6 months of history",
  pro_plus: "everything in Pro, plus 5,000 keywords, 4 workspaces with 6 seats each, the keyword simulator, ranked keywords, 8 competitors per app, and a full year of history",
};

function dollars(cents: number) {
  return `$${(cents / 100).toLocaleString("en-US")}`;
}

// Subject and body follow the call one-pager: a year of the plan, the
// specialist free, the price, then what happens after paying.
export function bundleEmailSubject(offer: BundleOffer): string {
  return `A year of AppASO ${BUNDLES[offer].label}, with your growth specialist free`;
}

// Deadline in words: "for 24 hours", or for 7 days the date it ends. A
// 7-day link lasts until midnight at the end of that date in UTC-12
// (libs/stripe/bundle-link.ts), so the date holds in any time zone.
function linkLasts(duration: "24h" | "7d", expiresAt: string): string {
  if (duration === "24h") return "for 24 hours";
  const day = new Date(new Date(expiresAt).getTime() - 12 * 60 * 60 * 1000 - 1000).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  return `for 7 days, until ${day}`;
}

export function bundleEmailBody({ offer, url, firstName, email, duration, expiresAt }: { offer: BundleOffer; url: string; firstName: string; email: string; duration: "24h" | "7d"; expiresAt: string }): string {
  const bundle = BUNDLES[offer];
  const plan = PLANS.find((p) => p.id === bundle.plan);
  const yearValue = dollars((plan?.priceMonthlyCents ?? 0) * 12);
  const yearly = plan?.priceYearlyCents ?? 0;
  const name = firstName.trim();

  // Against the public yearly price: below it is "$X off yearly Pro+", at it
  // the plan costs what it always does. Either way the help costs nothing.
  const priceLine = bundle.amountCents < yearly
    ? `It's ${dollars(bundle.amountCents)} instead of ${dollars(yearly)}: ${dollars(yearly - bundle.amountCents)} off yearly ${bundle.label}, and the expert help is on us.`
    : `It's ${dollars(bundle.amountCents)}, the price of yearly ${bundle.label}, and the expert help is on us.`;

  const account = email
    ? `Pay with ${email} and your account is ready right away: you'll get an email to set your password and log in. Already have an AppASO account with that email? It goes straight onto it.`
    : `Your account is ready right after you pay: you'll get an email at the address you use at checkout to set your password and log in. Already have an AppASO account? Use the same email and it goes straight onto it.`;

  return `Hi ${name || "there"},

Thanks for your time today and for walking me through your app.

As promised, here's your offer: a year of AppASO ${bundle.label}, with me as your growth specialist, free.

${priceLine} One payment. Nothing renews.

12 months of AppASO ${bundle.label} (${yearValue} value): ${HIGHLIGHTS[bundle.plan]}.

Growth strategy with me ($1,000 value), free:
- A full review of your app, from store listing to purchase: your ASO and your funnel.
- A written action plan.
- A 60-minute strategy call within 7 days. I'll send you a booking link so you pick the date and time.
- An implementation review.
- A 30-minute progress call.
- 30-day email support.
- Bonus: The App Growth Playbook, with 10 chapters, 49 lessons and 101 pages.

What happens next:
- Today: you pay once.
- Right after: I start reviewing your app.
- Within 7 days: our strategy call.
- The month after: you fix and grow, with my support.

Here's your link: ${url}

${account}

The link works ${linkLasts(duration, expiresAt)}. Any questions, just reply to this email.

Best,`;
}
