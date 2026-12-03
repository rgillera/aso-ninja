"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExclamationTriangleIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { usePlanSlug, useTrialEndsAt } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { createClient } from "@/libs/supabase/client";
import type { WorkspaceUsage } from "@/libs/contracts";

// The relevancy & opportunity pool is lifetime (relevancy_limit), so once
// it's used up every new keyword is tracked without those scores. Shared by
// Keyword Research and Monitor Performance so both explain it the same way.
export function RelevancyLimitBanner({ onDismiss }: { onDismiss: () => void }) {
  const planSlug = usePlanSlug();
  const trialEndsAt = useTrialEndsAt();
  return (
    <div className="flex items-center gap-2 px-4 py-2.5 bg-indigo-500/10 border-b border-indigo-500/20 text-indigo-300 light:text-indigo-600 text-xs">
      <ExclamationTriangleIcon className="size-4 shrink-0" />
      <span className="flex-1">
        {trialEndsAt ? (
          <>
            You&apos;ve scored all 200 keywords included in your Pro trial. Paid Pro scores up to 1,000. New
            keywords will still be tracked, just without relevancy &amp; opportunity scores.{" "}
            <Link href="/dashboard/subscription" className="underline underline-offset-2 hover:no-underline">
              Upgrade to Pro for 1,000
            </Link>
          </>
        ) : (
          <>
            You&apos;ve used up your plan&apos;s relevancy &amp; opportunity scoring pool. New keywords will still be
            tracked, just without those scores.{" "}
            {isPlanAtLeast(planSlug, "pro_plus") ? (
              <a
                href={process.env.NEXT_PUBLIC_MANAGED_ASO_CALENDLY_URL ?? "mailto:hello@appaso.io"}
                className="underline underline-offset-2 hover:no-underline"
              >
                Contact us for a custom plan
              </a>
            ) : (
              <Link href="/dashboard/subscription" className="underline underline-offset-2 hover:no-underline">
                {planSlug === "pro" ? "Upgrade to Pro+ for a bigger pool" : "Upgrade to Pro for a bigger pool"}
              </Link>
            )}
          </>
        )}
      </span>
      <button onClick={onDismiss} className="shrink-0 hover:text-indigo-200">
        <XMarkIcon className="size-4" />
      </button>
    </div>
  );
}

// For pages without per-row "Limit" badges to go by: asks the owner's usage
// whether the pool is used up. Free has no pool at all (its scores are
// plan-locked instead), so it never counts as exhausted.
export function useRelevancyPoolExhausted(workspaceId: string | null | undefined): boolean {
  const planSlug = usePlanSlug();
  const active = !!workspaceId && planSlug !== "free";
  // Keyed by workspace so a switch never shows the previous one's answer.
  const [result, setResult] = useState<{ workspaceId: string; exhausted: boolean } | null>(null);
  useEffect(() => {
    if (!active || !workspaceId) return;
    let cancelled = false;
    createClient()
      .rpc("get_workspace_usage", { p_workspace_id: workspaceId })
      .single()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const usage = data as WorkspaceUsage;
        setResult({ workspaceId, exhausted: usage.relevancy_limit !== null && usage.relevancy_scored_count >= usage.relevancy_limit });
      });
    return () => { cancelled = true; };
  }, [active, workspaceId]);
  return active && result?.workspaceId === workspaceId && result.exhausted;
}
