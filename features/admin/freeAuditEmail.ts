// The free-audit email for people whose Pro trial ended and who are now on
// Free. Copied from Admin → Audit Outreach and sent by hand, so it stops at "Best," for
// the sender's own signature. Edit the wording here.

const calendlyUrl = process.env.NEXT_PUBLIC_CALENDLY_URL;

function bookingLine(): string {
  return calendlyUrl
    ? `You can pick a time here:\n${calendlyUrl}`
    : "Just reply with a time that suits you and I'll set it up.";
}

export function freeAuditEmailSubject(appName: string | null): string {
  return `Free audit for ${appName ?? "your app"}?`;
}

// No app added (or no booking link set) still reads as a complete email.
export function freeAuditEmailBody({ firstName, appName }: { firstName: string | null; appName: string | null }): string {
  const app = appName ?? "your app";

  return `Hi ${firstName ?? "there"},

Thanks for giving AppASO a try. I saw your Pro trial has ended, so I wanted to reach out and offer some help with ${app}.

Would you be up for a free 15-minute audit call? We'll go through your store listing together, and I'll show you:

- What's holding back your downloads
- Keywords your competitors rank for that you're missing
- What I'd change first

It's free and there's no commitment. You'll leave with a clear list of fixes you can make yourself, and you don't need to upgrade to use them.

${bookingLine()}

Best,`;
}

// Sent as a reply in the same thread after 4 to 5 days of silence, so it has
// no subject of its own.
export function freeAuditFollowupBody({ firstName, appName }: { firstName: string | null; appName: string | null }): string {
  return `Hi ${firstName ?? "there"},

Just checking in case you missed this. I'm still happy to do a free audit of ${appName ?? "your app"} on a 15-minute call, no commitment.

${bookingLine()}

If now isn't a good time, no worries at all.

Best,`;
}
