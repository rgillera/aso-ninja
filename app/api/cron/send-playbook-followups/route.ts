import { NextResponse } from "next/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { getResendClient } from "@/libs/resend";
import {
  PLAYBOOK_FOLLOWUP_SUBJECT,
  renderPlaybookFollowupHtml,
  renderPlaybookFollowupText,
} from "@/libs/email/playbook-followup";

// One free-audit email per playbook download (features/portal/PortalPlaybook),
// sent DELAY_DAYS after the playbook email. Rows are marked sent so a rerun
// never emails the same address twice.
const DELAY_DAYS = 3;
const SEND_LIMIT = 100;
const FROM = "AppASO <hello@appaso.io>";

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createAdminClient();
  const cutoff = new Date(Date.now() - DELAY_DAYS * 86_400_000).toISOString();

  const { data: pending, error } = await supabase
    .from("playbook_downloads")
    .select("email")
    .is("audit_email_sent_at", null)
    .lte("created_at", cutoff)
    .order("created_at", { ascending: true })
    .limit(SEND_LIMIT);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const resend = getResendClient();
  const html = renderPlaybookFollowupHtml();
  const text = renderPlaybookFollowupText();
  let sent = 0;
  let failed = 0;

  for (const { email } of pending ?? []) {
    const { error: sendError } = await resend.emails.send({
      from: FROM,
      to: email,
      subject: PLAYBOOK_FOLLOWUP_SUBJECT,
      html,
      text,
      headers: { "List-Unsubscribe": "<mailto:hello@appaso.io?subject=unsubscribe>" },
    });

    if (sendError) {
      console.error("[playbook-followup] send failed:", sendError);
      failed++;
      continue;
    }

    await supabase
      .from("playbook_downloads")
      .update({ audit_email_sent_at: new Date().toISOString() })
      .eq("email", email);
    sent++;
  }

  return NextResponse.json({ sent, failed });
}
