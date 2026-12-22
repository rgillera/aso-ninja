"use client";

import { useActionState } from "react";
import { ArrowDownTrayIcon, CheckCircleIcon } from "@heroicons/react/20/solid";
import { requestPlaybookAction } from "./actions";
import { PLAYBOOK_PATH } from "./constants";

// Same booking link as the homepage's free-audit section.
const auditUrl = process.env.NEXT_PUBLIC_CALENDLY_URL;

const downloadClass =
  "group inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-indigo-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500";

function DownloadLink({ label }: { label: string }) {
  return (
    <a href={PLAYBOOK_PATH} download className={downloadClass}>
      <ArrowDownTrayIcon className="size-4" aria-hidden="true" />
      {label}
    </a>
  );
}

// Signed-in users already gave us their email, so they skip the form.
export default function PlaybookForm({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [state, action, pending] = useActionState(requestPlaybookAction, null);

  if (isAuthenticated) return <DownloadLink label="Download the playbook" />;

  if (state?.success) {
    return (
      <div className="rounded-2xl bg-indigo-50 p-5 ring-1 ring-indigo-100">
        <p className="flex items-center gap-2 text-sm font-semibold text-gray-950">
          <CheckCircleIcon className="size-5 text-indigo-600" aria-hidden="true" />
          Check your inbox, we&apos;ve sent you a copy.
        </p>
        <p className="mt-1 text-sm text-gray-600">Or download it right now:</p>
        <div className="mt-4">
          <DownloadLink label="Download PDF" />
        </div>
        <p className="mt-5 border-t border-indigo-100 pt-4 text-sm text-gray-600">
          Want us to look at your app instead?{" "}
          <a
            href={auditUrl ?? "mailto:hello@appaso.io?subject=Free%20audit"}
            target={auditUrl ? "_blank" : undefined}
            rel={auditUrl ? "noopener noreferrer" : undefined}
            className="font-semibold text-indigo-600 hover:text-indigo-500"
          >
            Book a free 15-minute audit
          </a>
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="max-w-md">
      <div className="flex flex-col gap-3 sm:flex-row">
        <label htmlFor="playbook-email" className="sr-only">
          Email address
        </label>
        <input
          id="playbook-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@company.com"
          className="min-w-0 flex-1 rounded-full border-0 bg-white px-5 py-3 text-sm text-gray-950 shadow-sm ring-1 ring-gray-950/10 placeholder:text-gray-400 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
        />
        {/* Honeypot, hidden from people and screen readers. */}
        <input type="text" name="company" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
        <button type="submit" disabled={pending} className={`${downloadClass} disabled:opacity-60`}>
          <ArrowDownTrayIcon className="size-4" aria-hidden="true" />
          {pending ? "Sending..." : "Get the free playbook"}
        </button>
      </div>
      {state?.error && <p className="mt-2 text-sm text-red-600">{state.error}</p>}
      <p className="mt-3 text-xs text-gray-500">Free PDF, sent to your inbox. No account needed.</p>
    </form>
  );
}
