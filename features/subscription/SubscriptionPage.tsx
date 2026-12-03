"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { CheckIcon, SparklesIcon } from "@heroicons/react/20/solid";
import { PLANS, SELLABLE_PLANS, type PlanId } from "./plans";
import { UpgradeButton, type CardTone } from "./UpgradeButton";
import { StartTrialButton } from "./StartTrialButton";
import type { WorkspaceUsage } from "@/libs/contracts";
import { freeAuditLink } from "./freeAudit";
import { trialDaysLeft } from "@/features/dashboard/PlanContext";

// Free audit offer below the self-serve plans.
function FreeAuditCard() {
  const call = freeAuditLink("subscription_card");
  return (
    <div className="mt-10 flex flex-col gap-5 rounded-2xl bg-white/[0.03] light:bg-white ring-1 ring-white/[0.08] light:ring-black/5 light:shadow-sm p-6 md:flex-row md:items-center">
      <div className="min-w-0 flex-1">
        <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-[10px] font-medium text-emerald-400 light:text-emerald-700">
          Free
        </span>
        <h2 className="mt-3 text-lg font-semibold text-white light:text-gray-900">Not sure where to start? Get a free ASO audit</h2>
        <p className="mt-1 text-sm text-gray-400 light:text-gray-600">
          An ASO specialist reviews your listing, keywords, and competitors, then walks you through the biggest wins on a call. No cost, no obligation.
        </p>
      </div>
      <a
        href={call.href}
        target={call.external ? "_blank" : undefined}
        rel={call.external ? "noopener noreferrer" : undefined}
        className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-400"
      >
        Book my free audit
      </a>
    </div>
  );
}

// Stripe redirects back here as soon as checkout completes, but the plan
// upgrade itself lands a moment later via webhook. Poll a few times so the
// page catches up without the user having to refresh manually.
function useRefreshUntilUpgraded(success: boolean) {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!success) return;

    let attempts = 0;
    const id = setInterval(() => {
      attempts += 1;
      router.refresh();
      if (attempts >= 6) {
        clearInterval(id);
        router.replace(pathname);
      }
    }, 1500);

    return () => clearInterval(id);
  }, [success, router, pathname]);
}

type Props = {
  currentPlanId: PlanId;
  workspaceId: string;
  usage?: WorkspaceUsage;
  pendingCancellation?: { currentPeriodEnd: string | null } | null;
  trialEndsAt?: string | null;
  // Free owner who never had a Pro trial: Pro's card offers it instead of
  // going straight to checkout.
  canStartTrial?: boolean;
  // Subscribed before the current prices went live, so they keep their old
  // price: shows the new-pricing note.
  showPriceLockNote?: boolean;
};

type Billing = "monthly" | "yearly";

// Same three card treatments as the marketing pricing cards (PortalPricing.tsx),
// with dark-theme counterparts since the dashboard defaults to dark. Text
// sizes stay dashboard-sized; only the colors carry over.
const toneByPlan: Record<PlanId, CardTone> = {
  free: "default",
  basic: "default",
  pro: "featured",
  pro_plus: "default",
  enterprise: "premium",
};

const cardStyles: Record<CardTone, {
  card: string;
  title: string;
  subtitle: string;
  desc: string;
  check: string;
  feature: string;
  badge: string;
  divider: string;
}> = {
  default: {
    card: "bg-[#141417] light:bg-white ring-1 ring-white/[0.08] light:ring-black/5 light:shadow-sm",
    title: "text-white light:text-gray-900",
    subtitle: "text-gray-500",
    desc: "text-gray-400 light:text-gray-600",
    check: "text-indigo-400 light:text-indigo-600",
    feature: "text-gray-300 light:text-gray-700",
    badge: "bg-indigo-500/15 text-indigo-300 light:bg-indigo-50 light:text-indigo-700",
    divider: "border-white/[0.08] light:border-black/[0.08]",
  },
  featured: {
    card: "bg-gradient-to-br from-indigo-600 to-violet-600 ring-1 ring-indigo-400/40 shadow-lg shadow-indigo-900/30",
    title: "text-white",
    subtitle: "text-indigo-200",
    desc: "text-indigo-100",
    check: "text-white",
    feature: "text-indigo-50",
    badge: "bg-white/20 text-white",
    divider: "border-white/20",
  },
  premium: {
    card: "bg-gradient-to-br from-gray-900 to-indigo-950 ring-1 ring-white/[0.08] shadow-lg",
    title: "text-white",
    subtitle: "text-gray-400",
    desc: "text-gray-400",
    check: "text-emerald-400",
    feature: "text-gray-300",
    badge: "bg-white/10 text-gray-300",
    divider: "border-white/10",
  },
};

// Whole-dollar amounts drop the decimals ("$149" not "$149.00"); anything
// with cents keeps two decimal places ("$12.49").
function formatPrice(cents: number) {
  const dollars = cents / 100;
  return cents % 100 === 0
    ? `$${dollars.toLocaleString()}`
    : `$${dollars.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// How close a capped bar is to its limit: amber from 70%, red once full, so
// a limit about to block an add stands out before the user hits it.
type UsageLevel = "ok" | "near" | "full";

const USAGE_COLORS: Record<UsageLevel, { bar: string; barOnColor: string; count: string; countOnColor: string }> = {
  ok: { bar: "bg-indigo-500", barOnColor: "bg-white", count: "", countOnColor: "" },
  near: { bar: "bg-amber-500", barOnColor: "bg-amber-300", count: "text-amber-500 light:text-amber-600", countOnColor: "text-amber-200" },
  full: { bar: "bg-red-500", barOnColor: "bg-red-300", count: "text-red-400 light:text-red-600", countOnColor: "text-red-200" },
};

function UsageBar({ label, used, limit, frozen, onColor, hint }: { label: string; used: number; limit: number | null; frozen?: number; onColor?: boolean; hint?: string }) {
  const pct = limit === null ? 0 : Math.min(100, (used / Math.max(limit, 1)) * 100);
  const level: UsageLevel = limit === null ? "ok" : used >= limit ? "full" : pct >= 70 ? "near" : "ok";
  const colors = USAGE_COLORS[level];
  return (
    <div>
      <div className={`flex items-center justify-between gap-3 text-xs ${onColor ? "text-indigo-100" : "text-gray-400 light:text-gray-600"}`}>
        <span className="truncate">{label}</span>
        <span className={`shrink-0 whitespace-nowrap tabular-nums ${onColor ? colors.countOnColor : colors.count}`}>
          {limit === null ? used.toLocaleString() : `${used.toLocaleString()} / ${limit.toLocaleString()}`}
          {!!frozen && <span className="ml-1.5 text-amber-500 light:text-amber-700">({frozen.toLocaleString()} paused)</span>}
        </span>
      </div>
      {/* Unlimited: just the count, an empty track would read as "0% used". */}
      {limit !== null && (
        <div className={`mt-1.5 h-1.5 rounded-full ${onColor ? "bg-white/20" : "bg-white/[0.06] light:bg-black/[0.05]"}`}>
          <div
            className={`h-full rounded-full transition-colors ${onColor ? colors.barOnColor : colors.bar}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
      {hint && <p className={`mt-1.5 text-[11px] ${onColor ? "text-indigo-200/80" : "text-gray-500"}`}>{hint}</p>}
    </div>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

export default function SubscriptionPage({
  currentPlanId,
  workspaceId,
  usage,
  pendingCancellation,
  trialEndsAt,
  canStartTrial = false,
  showPriceLockNote = false,
}: Props) {
  const currentPlan = PLANS.find((p) => p.id === currentPlanId);
  const currentPlanIndex = PLANS.findIndex((p) => p.id === currentPlanId);
  // A retired plan (Basic) only shows up for a workspace still subscribed to it.
  const sellablePlans = PLANS.filter(
    (plan) => SELLABLE_PLANS.includes(plan) || (plan.retired && plan.id === currentPlanId)
  );
  const frozenTotal = usage
    ? usage.keyword_frozen_count + usage.app_frozen_count + usage.member_frozen_count
    : 0;
  const searchParams = useSearchParams();
  // Carry over the toggle the visitor picked on the public pricing grid
  // (PortalPricing links through signup with ?billing=yearly|monthly), and
  // otherwise open on monthly like the public grid does.
  const [billing, setBilling] = useState<Billing>(
    searchParams.get("billing") === "yearly" ? "yearly" : "monthly"
  );
  useRefreshUntilUpgraded(searchParams.get("success") === "1");

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[85rem] px-6 py-10">
        <div className="mb-8">
          <Link
            href="/dashboard"
            className="text-sm text-gray-500 hover:text-white light:hover:text-gray-900 transition-colors"
          >
            ← Back to dashboard
          </Link>
          <h1 className="mt-4 text-2xl font-semibold text-white light:text-gray-900">Subscription</h1>
          <p className="mt-1 text-sm text-gray-400 light:text-gray-600">
            {trialEndsAt ? (
              <>
                You&apos;re on a free <span className="text-gray-200 light:text-gray-800 font-medium">Pro trial</span> with <span className="text-gray-200 light:text-gray-800 font-medium">{trialDaysLeft(trialEndsAt)} {trialDaysLeft(trialEndsAt) === 1 ? "day" : "days"} left</span>, until {formatDate(trialEndsAt)}. Upgrade to keep Pro, or you&apos;ll move to the Free Plan.
              </>
            ) : (
              <>
                You&apos;re currently on the <span className="text-gray-200 light:text-gray-800 font-medium">{currentPlan?.name}</span>.
              </>
            )}
          </p>
        </div>

        {showPriceLockNote && (
        <div className="mb-8 rounded-xl bg-indigo-500/10 ring-1 ring-indigo-500/20 px-4 py-3 text-sm text-indigo-200 light:text-indigo-800">
          <span className="font-semibold">New pricing.</span> Pro is now {formatPrice(PLANS.find((p) => p.id === "pro")!.priceMonthlyCents)}/mo and Pro+ is {formatPrice(PLANS.find((p) => p.id === "pro_plus")!.priceMonthlyCents)}/mo, so we can keep improving our infrastructure and data.{" "}
          Your current price stays the same for as long as your subscription stays active.
        </div>
        )}

        {frozenTotal > 0 && (
          <div className="mb-8 rounded-xl bg-amber-500/10 ring-1 ring-amber-500/20 px-4 py-3 text-sm text-amber-300 light:text-amber-700">
            {`${frozenTotal.toLocaleString()} ${frozenTotal === 1 ? "item is" : "items are"} paused because they exceed your plan's limits. Upgrade to resume tracking them.`}
          </div>
        )}

        <div className="mb-8 inline-flex items-center gap-1 rounded-full bg-white/[0.06] light:bg-white p-1 light:shadow-sm light:ring-1 light:ring-black/5">
          <button
            type="button"
            onClick={() => setBilling("monthly")}
            className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
              billing === "monthly"
                ? "bg-indigo-500 light:bg-indigo-600 text-white shadow-sm"
                : "text-gray-400 light:text-gray-500 hover:text-gray-200 light:hover:text-gray-900"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBilling("yearly")}
            className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
              billing === "yearly"
                ? "bg-indigo-500 light:bg-indigo-600 text-white shadow-sm"
                : "text-gray-400 light:text-gray-500 hover:text-gray-200 light:hover:text-gray-900"
            }`}
          >
            Yearly
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                billing === "yearly"
                  ? "bg-white/20 text-white"
                  : "bg-indigo-500/15 light:bg-indigo-50 text-indigo-300 light:text-indigo-600"
              }`}
            >
              2 months free
            </span>
          </button>
        </div>

        <div className={`grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4 ${sellablePlans.length > 4 ? "xl:grid-cols-5" : ""}`} style={{ paddingTop: "1rem" }}>
          {sellablePlans.map((plan) => {
            const isCurrent = plan.id === currentPlanId;
            // During the signup trial billing still says Free, but the user is
            // using Pro, so Pro's card carries the trial pill and usage while
            // Free's card shows what they'll drop to.
            const isTrialPlan = !!trialEndsAt && plan.id === "pro";
            const showsUsage = trialEndsAt ? isTrialPlan : isCurrent;
            const offersTrial = canStartTrial && !trialEndsAt && plan.id === "pro";
            const isPopular = plan.id === "pro";
            const isDowngrade = PLANS.indexOf(plan) < currentPlanIndex;
            const isFree = plan.priceMonthlyCents === 0;
            const displayCents = isFree
              ? 0
              : billing === "yearly"
                ? plan.priceYearlyCents
                : plan.priceMonthlyCents;

            const tone = toneByPlan[plan.id];
            const c = cardStyles[tone];

            return (
              <div
                key={plan.id}
                className={`relative flex flex-col rounded-2xl p-6 ${c.card} ${
                  isCurrent && !trialEndsAt && tone === "default" ? "!ring-indigo-500/60" : ""
                }`}
              >
                {isPopular && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-bold text-indigo-600 shadow-sm ring-1 ring-black/5">
                      <SparklesIcon className="size-3.5" />
                      Most Popular
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <h2 className={`text-base font-semibold ${c.title}`}>{plan.name.replace(/ Plan$/, "")}</h2>
                  {isTrialPlan ? (
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${c.badge}`}>
                      Pro trial · {trialDaysLeft(trialEndsAt)}d left
                    </span>
                  ) : offersTrial ? (
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${c.badge}`}>
                      7-day free trial
                    </span>
                  ) : plan.badge && (
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${c.badge}`}>
                      {plan.badge}
                    </span>
                  )}
                </div>

                <div className="mt-3 flex items-baseline gap-1.5">
                  <span className={`text-3xl font-bold ${c.title}`}>
                    {plan.contactSales ? "Custom" : isFree ? "Free" : formatPrice(displayCents)}
                  </span>
                  {!isFree && !plan.contactSales && (
                    <span className={`text-xs ${c.subtitle}`}>{billing === "yearly" ? "/ yr" : "/ mo"}</span>
                  )}
                </div>
                {!isFree && !plan.contactSales && billing === "yearly" && (
                  <p className={`mt-1 text-xs font-semibold ${c.subtitle}`}>
                    {formatPrice(plan.priceYearlyCents)} billed yearly · save {formatPrice(plan.priceMonthlyCents * 12 - plan.priceYearlyCents)}
                  </p>
                )}

                <p className={`mt-3 text-sm leading-relaxed ${c.desc}`}>{plan.description}</p>

                <ul className="mt-5 flex-1 space-y-2.5">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5">
                      <CheckIcon className={`size-4 shrink-0 mt-0.5 ${c.check}`} aria-hidden="true" />
                      <span className={`text-xs ${c.feature}`}><PlanFeature text={f} /></span>
                    </li>
                  ))}
                </ul>

                {showsUsage && usage && (
                  <div className={`mt-5 space-y-3 border-t pt-5 ${c.divider}`}>
                    {/* Unlimited keyword/app counts have nothing to fill a bar against, so only capped plans show them. */}
                    {usage.keyword_limit !== null && (
                      <UsageBar onColor={tone !== "default"} label="Keywords" used={usage.keyword_count} limit={usage.keyword_limit} frozen={usage.keyword_frozen_count} />
                    )}
                    {/* The trial scores a smaller pool than paid Pro (get_effective_plan), so say what upgrading unlocks. */}
                    {isTrialPlan && usage.relevancy_limit !== null && (
                      <UsageBar onColor={tone !== "default"} label="Relevancy & opportunity" used={usage.relevancy_scored_count} limit={usage.relevancy_limit} frozen={usage.relevancy_frozen_count} hint="1,000 keywords when you upgrade to Pro" />
                    )}
                    {usage.app_limit !== null && (
                      <UsageBar onColor={tone !== "default"} label="Apps" used={usage.app_count} limit={usage.app_limit} frozen={usage.app_frozen_count} />
                    )}
                    {(usage.member_limit !== 0 || usage.member_frozen_count > 0) && (
                      <UsageBar onColor={tone !== "default"} label="Members" used={usage.member_count} limit={usage.member_limit} frozen={usage.member_frozen_count} />
                    )}
                    {/* A 1-workspace plan always reads "1 / 1", which looks maxed out rather than informative. */}
                    {(usage.workspace_limit !== 1 || usage.workspace_count > 1) && (
                      <UsageBar onColor={tone !== "default"} label="Workspaces" used={usage.workspace_count} limit={usage.workspace_limit} />
                    )}
                  </div>
                )}

                {isCurrent && pendingCancellation && (
                  <p className={`mt-4 text-xs ${tone === "default" ? "text-amber-400 light:text-amber-700" : "text-amber-200"}`}>
                    {pendingCancellation.currentPeriodEnd
                      ? `Switches to Free on ${formatDate(pendingCancellation.currentPeriodEnd)}`
                      : "Switches to Free at the end of your billing period"}
                  </p>
                )}

                {offersTrial ? (
                  <StartTrialButton workspaceId={workspaceId} billing={billing} />
                ) : (
                <UpgradeButton
                  planSlug={plan.id}
                  workspaceId={workspaceId}
                  isCurrent={isCurrent}
                  isDowngrade={isDowngrade}
                  billing={billing}
                  trialDays={plan.trialDays}
                  tone={tone}
                  label={trialEndsAt ? (isTrialPlan ? "Keep Pro" : isCurrent ? "After your trial" : undefined) : undefined}
                  initialScheduledFor={
                    plan.id === "free" ? (pendingCancellation ? pendingCancellation.currentPeriodEnd : undefined) : undefined
                  }
                />
                )}
              </div>
            );
          })}
        </div>

        <FreeAuditCard />
      </div>
    </main>
  );
}

// The keyword allowance is the main thing that changes between plans, so its
// number ("1,000" or "Custom") is bold on every card. Nothing else is.
const KEYWORD_COUNT = /^([\d,]+|Custom)(?= (?:number of |tracked )?keywords$)/;

function PlanFeature({ text }: { text: string }) {
  const match = KEYWORD_COUNT.exec(text);
  if (!match) return text;
  return <><span className="font-semibold">{match[1]}</span>{text.slice(match[1].length)}</>;
}
