// Sent once, a few days after someone requested the ASO playbook from the
// homepage (app/api/cron/send-playbook-followups). Written as a short
// personal note rather than a newsletter, so replies come back to us.

const calendlyUrl = process.env.NEXT_PUBLIC_CALENDLY_URL;

export const PLAYBOOK_FOLLOWUP_SUBJECT = "Want a second pair of eyes on your app?";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function renderPlaybookFollowupText(): string {
  const booking = calendlyUrl
    ? `You can pick a time here:\n${calendlyUrl}`
    : "Just reply with a time that suits you and we'll set it up.";

  return `Hi there,

A few days ago you downloaded The App Store Optimization Playbook. Hope it's been useful so far.

If you'd rather skip ahead, we can go through your app together. We offer a free 15-minute audit call where an ASO specialist reviews your store listing live and shows you:

- What's holding back your downloads
- Keywords your competitors rank for that you're missing
- What to change first

It's free and there's no commitment. You'll leave with a clear list of fixes you can make yourself.

${booking}

Tip: bring your App Store or Google Play link, and your keyword shortlist if you've started one.

Best,
The AppASO team

If you'd rather not get emails like this, just reply "stop".`;
}

export function renderPlaybookFollowupHtml(): string {
  const booking = calendlyUrl
    ? `<p><a href="${escapeHtml(calendlyUrl)}" style="display: inline-block; background: #6366f1; color: #ffffff; padding: 10px 18px; border-radius: 8px; text-decoration: none; font-weight: 600;">Book a free audit</a></p>`
    : `<p>Just reply with a time that suits you and we'll set it up.</p>`;

  return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 15px; line-height: 1.6; color: #111827; max-width: 560px;">
  <p>Hi there,</p>
  <p>A few days ago you downloaded <strong>The App Store Optimization Playbook</strong>. Hope it's been useful so far.</p>
  <p>If you'd rather skip ahead, we can go through your app together. We offer a free 15-minute audit call where an ASO specialist reviews your store listing live and shows you:</p>
  <ul>
    <li>What's holding back your downloads</li>
    <li>Keywords your competitors rank for that you're missing</li>
    <li>What to change first</li>
  </ul>
  <p>It's free and there's no commitment. You'll leave with a clear list of fixes you can make yourself.</p>
  ${booking}
  <p>Tip: bring your App Store or Google Play link, and your keyword shortlist if you've started one.</p>
  <p>Best,<br/>The AppASO team</p>
  <p style="color: #6b7280; font-size: 12px;">If you'd rather not get emails like this, just reply "stop".</p>
</div>`;
}
