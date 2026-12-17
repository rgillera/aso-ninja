import type { Metadata } from "next";
import LegalLayout from "@/components/LegalLayout";

export const metadata: Metadata = {
  title: "Anti-Spam Policy",
  description: "AppASO prohibits promoting appaso.io through spam by anyone, including us.",
  alternates: {
    canonical: "/anti-spam",
  },
  openGraph: {
    type: "website",
    url: "/anti-spam",
    title: "Anti-Spam Policy | AppASO",
    description: "AppASO prohibits promoting appaso.io through spam by anyone, including us.",
  },
};

const LAST_UPDATED = "December 17, 2026";

export default function AntiSpamPage() {
  return (
    <LegalLayout title="Anti-Spam Policy" lastUpdated={LAST_UPDATED}>
      <section>
        <p>
          AppASO does not send spam and does not allow anyone to promote appaso.io with it. Sending bulk,
          untargeted, or deceptive messages that advertise appaso.io, or any AppASO product or service, is
          strictly prohibited. This applies to all senders, including AppASO itself, our employees and
          contractors, affiliates, partners, and any third party.
        </p>
      </section>

      <section>
        <h2>What we prohibit</h2>
        <ul>
          <li>Bulk or mass messages sent to recipients who have not asked to hear from us.</li>
          <li>Messages sent to purchased, rented, or shared email lists.</li>
          <li>Messages with false or misleading sender details, subject lines, or content.</li>
          <li>Messages that hide or ignore a request to stop receiving them.</li>
          <li>Promotion of appaso.io through SMS, instant messages, social media messages, or forum and comment spam.</li>
        </ul>
      </section>

      <section>
        <h2>How we email</h2>
        <ul>
          <li>Account and service email goes only to people who signed up for AppASO.</li>
          <li>
            Any business outreach we do is low volume and written one to one, sent only to app developers
            at the business contact address they publish on their public app store listing, and only about
            their own app.
          </li>
          <li>Outreach is never sent from appaso.io and never contains links to appaso.io.</li>
          <li>Every message clearly identifies us and offers a simple way to opt out, and opt-outs are honored promptly and permanently.</li>
          <li>Our email is authenticated with SPF, DKIM, and DMARC.</li>
        </ul>
      </section>

      <section>
        <h2>Enforcement</h2>
        <p>
          Any affiliate, partner, or user found promoting AppASO through spam will have their account,
          partnership, or affiliate relationship terminated, and any related commissions or credits will be
          forfeited.
        </p>
      </section>

      <section>
        <h2>Report spam</h2>
        <p>
          If you received a message about AppASO that you believe is spam, please forward it with full
          headers to <a href="mailto:abuse@appaso.io">abuse@appaso.io</a>. We investigate every report.
        </p>
      </section>
    </LegalLayout>
  );
}
