// Sent once per address when someone requests the ASO playbook from the
// homepage (requestPlaybookAction in features/playbook/actions.ts).

export type PlaybookEmail = {
  downloadUrl: string;
  signupUrl: string;
  // Free-audit booking link (NEXT_PUBLIC_CALENDLY_URL). Null falls back to "reply".
  auditUrl: string | null;
};

export const PLAYBOOK_SUBJECT = "Your App Store Optimization Playbook";

export function renderPlaybookHtml(e: PlaybookEmail): string {
  return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 15px; line-height: 1.6; color: #111827;">
  <p>Hi there,</p>
  <p>Here's your copy of <strong>The App Store Optimization Playbook</strong>: 7 lessons on keywords, store page conversion, competitor research, localization, reviews and the routine that keeps your rankings growing.</p>
  <p><a href="${e.downloadUrl}" style="display: inline-block; background: #6366f1; color: #ffffff; padding: 10px 18px; border-radius: 8px; text-decoration: none; font-weight: 600;">Download the playbook (PDF)</a></p>
  <p>Start with Lesson 1 and build your keyword shortlist this week. When you're ready to score it, <a href="${e.signupUrl}" style="color: #4f46e5;">try AppASO free</a>.</p>
  <p>Questions? Just reply to this email.</p>
  <p>The AppASO team</p>
  <p style="color: #4b5563;">P.S. Prefer a walkthrough? We do free 15-minute audits of your store listing: ${
    e.auditUrl
      ? `<a href="${e.auditUrl.replace(/"/g, "&quot;")}" style="color: #4f46e5;">book a time</a>.`
      : "just reply with a time that suits you."
  }</p>
</div>`;
}

export function renderPlaybookText(e: PlaybookEmail): string {
  return `Hi there,

Here's your copy of The App Store Optimization Playbook: 7 lessons on keywords, store page conversion, competitor research, localization, reviews and the routine that keeps your rankings growing.

Download the playbook (PDF): ${e.downloadUrl}

Start with Lesson 1 and build your keyword shortlist this week. When you're ready to score it, try AppASO free: ${e.signupUrl}

Questions? Just reply to this email.

The AppASO team

P.S. Prefer a walkthrough? We do free 15-minute audits of your store listing: ${
    e.auditUrl ? `book a time here: ${e.auditUrl}` : "just reply with a time that suits you."
  }`;
}
