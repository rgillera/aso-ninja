import type Stripe from "stripe";

// Bundles: 12 months of Pro or Pro+ plus 1 month of service, paid once and
// sold on a call. The admin Bundle Links page makes a checkout link per
// buyer; the Stripe webhook turns the payment into an account and plan.
export type BundlePlan = "pro" | "pro_plus";

// An offer is what a link sells: the plan it grants and the price. Several
// offers can grant the same plan, like a discounted Pro+ for a buyer who
// needs a lower price on the call. Offer keys go into link tokens, so keep
// existing keys as they are.
export type BundleOffer = BundlePlan | "pro_plus_discount";

// name and description are what the buyer sees at checkout and on the
// receipt; changing them here renames the Stripe product on the next link.
// label names the plan to the buyer (email subject and body); tag marks a
// variant on the admin button only. listCents is the usual price, shown
// beside a discounted one in the email. hidden takes an offer off the admin
// page while links already sent for it keep working.
export const BUNDLES: Record<
  BundleOffer,
  { plan: BundlePlan; label: string; tag?: string; hidden?: boolean; name: string; description: string; amountCents: number; listCents?: number }
> = {
  pro: {
    plan: "pro",
    label: "Pro",
    name: "AppASO Pro Annual + Growth Strategy",
    description: "12 months of AppASO Pro, plus growth strategy with your specialist: a full app review, a written action plan, a 60-minute strategy call within 7 days, an implementation review, a 30-minute progress call, 30-day email support, and The App Growth Playbook.",
    amountCents: 49000,
  },
  // Replaced on calls by pro_plus_discount (2026-12-03): $1,490 is the
  // public yearly Pro+ price, so this bundle only added the specialist.
  pro_plus: {
    plan: "pro_plus",
    label: "Pro+",
    hidden: true,
    name: "AppASO Pro+ Annual + Growth Strategy",
    description: "12 months of AppASO Pro+, plus growth strategy with your specialist: a full app review, a written action plan, a 60-minute strategy call within 7 days, an implementation review, a 30-minute progress call, 30-day email support, and The App Growth Playbook.",
    amountCents: 149000,
  },
  pro_plus_discount: {
    plan: "pro_plus",
    label: "Pro+",
    tag: "Discounted",
    name: "AppASO Pro+ Annual + Growth Strategy",
    description: "12 months of AppASO Pro+, plus growth strategy with your specialist: a full app review, a written action plan, a 60-minute strategy call within 7 days, an implementation review, a 30-minute progress call, 30-day email support, and The App Growth Playbook.",
    amountCents: 89000,
    listCents: 149000,
  },
};

export function isBundlePlan(value: unknown): value is BundlePlan {
  return value === "pro" || value === "pro_plus";
}

export function isBundleOffer(value: unknown): value is BundleOffer {
  return typeof value === "string" && Object.hasOwn(BUNDLES, value);
}

// The Stripe price for a bundle offer, found by lookup key or made the first time
// it's needed, so neither test nor live mode needs setting up by hand. The
// amount is part of the key: changing it in BUNDLES makes a new price
// instead of changing what earlier links charge.
export async function bundlePriceId(stripe: Stripe, offer: BundleOffer): Promise<string> {
  const bundle = BUNDLES[offer];
  const plan = bundle.plan;
  const lookupKey = `bundle_${plan}_${bundle.amountCents}`;
  const found = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1, expand: ["data.product"] });
  const existing = found.data[0];
  if (existing) {
    const product = existing.product as Stripe.Product;
    if (product.name !== bundle.name || product.description !== bundle.description) {
      await stripe.products.update(product.id, { name: bundle.name, description: bundle.description });
    }
    return existing.id;
  }

  // Product first: a price's inline product_data can't carry a description.
  const product = await stripe.products.create(
    { name: bundle.name, description: bundle.description, metadata: { plan } },
    { idempotencyKey: `bundle-product-${lookupKey}` }
  );
  const price = await stripe.prices.create(
    { product: product.id, currency: "usd", unit_amount: bundle.amountCents, lookup_key: lookupKey, metadata: { plan } },
    { idempotencyKey: `bundle-price-${lookupKey}` }
  );
  return price.id;
}
