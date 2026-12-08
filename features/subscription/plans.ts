export type PlanId = "free" | "basic" | "pro" | "pro_plus" | "enterprise";

export type Plan = {
  id: PlanId;
  name: string;
  priceMonthlyCents: number;
  // Already discounted: exactly 2 months free (10x the monthly price). Yearly
  // is shown only on the pricing grids; all other copy quotes $49/mo.
  priceYearlyCents: number;
  description: string;
  badge: string | null;
  features: string[];
  trialDays?: number;
  // No longer sold. Kept so existing subscribers still resolve to a plan
  // name/price, but hidden from every pricing grid.
  retired?: boolean;
  // Priced per deal: cards show "Custom" and the CTA books a call instead of
  // going to Stripe checkout.
  contactSales?: boolean;
};

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free Plan",
    priceMonthlyCents: 0,
    priceYearlyCents: 0,
    description: "Starts with 7 days of Pro, no card needed. Free forever after.",
    badge: "Always free",
    features: [
      "Weekly rank tracking",
      "100 tracked keywords",
      "1 workspace, 1 seat",
      "2 apps or countries (iOS & Android)",
      "Metadata editor",
      "Keyword translations",
    ],
  },
  {
    id: "basic",
    name: "Basic",
    priceMonthlyCents: 1680,
    priceYearlyCents: 16800,
    description: "Unlimited keywords, keyword & ranking monitoring, and metadata optimization across unlimited apps.",
    badge: null,
    retired: true,
    features: [
      "Everything in Free, plus:",
      "Unlimited keywords",
      "Relevancy & opportunity scoring (up to 100 keywords)",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthlyCents: 4900,
    priceYearlyCents: 49000,
    description: "For indie developers and small teams growing their apps.",
    badge: null,
    features: [
      "Everything in Free, plus:",
      "Daily rank tracking",
      "1,000 tracked keywords",
      "Relevancy & opportunity scoring",
      "1 workspace, 3 seats",
      "5 competitors per app",
      "6 months of history",
      "Unlimited apps & countries",
      "Daily timeline of your app's and competitors' listing changes",
      "Keyword Inspector",
      "Keyword Inspector relevancy for the top 10 apps",
      "Est. searches, impressions & downloads per keyword",
      "AI keyword suggestions",
      "Long tail keywords",
      "Intent grouping",
      "ASA & Market Intelligence",
      "ASO certification exam",
    ],
  },
  {
    id: "pro_plus",
    name: "Pro+",
    priceMonthlyCents: 14900,
    priceYearlyCents: 149000,
    description: "For teams scaling across markets and studios running multiple app portfolios.",
    badge: null,
    features: [
      "Everything in Pro, plus:",
      "5,000 tracked keywords",
      "4 workspaces, 6 seats each",
      "Ranked keywords",
      "Keyword simulator",
      "8 competitors per app",
      "1 year of history",
    ],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    priceMonthlyCents: 179640,
    priceYearlyCents: 1796400,
    description: "For large publishers, global brands & agencies.",
    badge: null,
    contactSales: true,
    features: [
      "Everything in Pro+, plus:",
      "Custom number of keywords",
      "Custom relevancy & opportunity scoring",
      "Custom workspaces & seats",
      "Custom number of competitors",
      "Custom history",
    ],
  },
];

// What the pricing grids show: every plan still on sale.
export const SELLABLE_PLANS = PLANS.filter((plan) => !plan.retired);
