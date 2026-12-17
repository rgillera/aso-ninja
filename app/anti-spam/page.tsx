import type { Metadata } from "next";
import LegalLayout from "@/components/LegalLayout";

export const metadata: Metadata = {
  title: "Anti-Spam Policy",
  description: "AppASO prohibits advertising appaso.io through unsolicited messages by anyone, including us.",
  alternates: {
    canonical: "/anti-spam",
  },
  openGraph: {
    type: "website",
    url: "/anti-spam",
    title: "Anti-Spam Policy | AppASO",
    description: "AppASO prohibits advertising appaso.io through unsolicited messages by anyone, including us.",
  },
};

const LAST_UPDATED = "December 17, 2026";

export default function AntiSpamPage() {
  return (
    <LegalLayout title="Anti-Spam Policy" lastUpdated={LAST_UPDATED}>
      <section>
        <p>
          AppASO has a zero-tolerance policy against spam. Advertising or promoting appaso.io, or any
          AppASO product or service, through unsolicited messages is strictly prohibited. This applies to
          all senders, including AppASO itself, our employees and contractors, affiliates, partners, and
          any third party.
        </p>
      </section>

      <section>
        <h2>What counts as unsolicited messages</h2>
        <p>
          Unsolicited messages include bulk or commercial email, SMS, instant messages, social media
          messages, forum or comment posts, and any other electronic messages sent to people who have not
          given clear permission to receive them.
        </p>
      </section>

      <section>
        <h2>Our own email</h2>
        <ul>
          <li>We only send account and service email to people who signed up for AppASO.</li>
          <li>We do not buy, rent, or scrape email lists.</li>
          <li>Every marketing email includes a working unsubscribe link, and opt-outs are honored promptly.</li>
          <li>Our email is authenticated with SPF, DKIM, and DMARC.</li>
        </ul>
      </section>

      <section>
        <h2>Enforcement</h2>
        <p>
          Any affiliate, partner, or user found promoting AppASO through unsolicited messages will have
          their account, partnership, or affiliate relationship terminated, and any related commissions or
          credits will be forfeited.
        </p>
      </section>

      <section>
        <h2>Report spam</h2>
        <p>
          If you received an unsolicited message that mentions appaso.io, please forward it with full
          headers to <a href="mailto:abuse@appaso.io">abuse@appaso.io</a>. We investigate every report.
        </p>
      </section>
    </LegalLayout>
  );
}
