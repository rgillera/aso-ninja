"use server";

import { isDisposableEmail } from "disposable-email-domains-js";
import { createAdminClient } from "@/libs/supabase/admin";
import { getResendClient } from "@/libs/resend";
import { PLAYBOOK_SUBJECT, renderPlaybookHtml, renderPlaybookText } from "@/libs/email/playbook";
import { PLAYBOOK_PATH } from "./constants";

export type PlaybookState = { error?: string; success?: true } | null;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function requestPlaybookAction(_prev: PlaybookState, formData: FormData): Promise<PlaybookState> {
  // Honeypot: hidden from people, filled by bots. Pretend it worked.
  if ((formData.get("company") as string | null)?.trim()) return { success: true };

  const email = ((formData.get("email") as string | null) ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return { error: "Enter a valid email address." };
  // Throwaway inboxes (mailinator and the like) are worthless leads and hurt
  // our sender reputation. Gmail, Outlook, iCloud etc. are still accepted.
  if (isDisposableEmail(email)) return { error: "Please use a permanent email address so the playbook reaches you." };

  // Insert first and email only for a new row, so the form can't be used to
  // send the same address mail over and over. Repeats still get the download.
  const { data: inserted, error } = await createAdminClient()
    .from("playbook_downloads")
    .upsert({ email }, { onConflict: "email", ignoreDuplicates: true })
    .select("email");
  if (error) {
    console.error("[playbook] save failed:", error);
    return { error: "Something went wrong. Please try again." };
  }

  if (inserted && inserted.length > 0) {
    const site = process.env.NEXT_PUBLIC_SITE_URL || "https://appaso.io";
    const payload = {
      downloadUrl: `${site}${PLAYBOOK_PATH}`,
      signupUrl: `${site}/signup`,
      auditUrl: process.env.NEXT_PUBLIC_CALENDLY_URL ?? null,
    };
    try {
      const { error: sendError } = await getResendClient().emails.send({
        from: "AppASO <hello@appaso.io>",
        to: email,
        subject: PLAYBOOK_SUBJECT,
        html: renderPlaybookHtml(payload),
        text: renderPlaybookText(payload),
      });
      if (sendError) console.error("[playbook] email failed:", sendError);
    } catch (err) {
      console.error("[playbook] email failed:", err);
    }
  }

  return { success: true };
}
