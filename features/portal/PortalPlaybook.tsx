import PortalEyebrow from "./PortalEyebrow";
import PlaybookForm from "@/features/playbook/PlaybookForm";

// Matches the contents page of public/app-store-optimization-playbook.pdf.
const LESSONS = [
  "Keywords & metadata",
  "Keyword research in AppASO.io",
  "Store page conversion",
  "Competitor & keyword gap research",
  "Localization",
  "Ratings & reviews",
  "Continuous ASO: tracking & iteration",
];

export default function PortalPlaybook({ isAuthenticated }: { isAuthenticated: boolean }) {
  return (
    <section id="playbook" className="bg-white py-24 sm:py-32">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-16 lg:grid-cols-2">
          <div>
            <PortalEyebrow>Free ASO playbook</PortalEyebrow>
            <h2 className="mt-4 text-balance text-4xl font-semibold tracking-tight text-gray-950 sm:text-5xl">
              The App Store Optimization{" "}
              <span className="bg-gradient-to-r from-indigo-600 to-violet-500 bg-clip-text text-transparent">Playbook</span>
            </h2>
            <p className="mt-6 text-lg text-gray-600">
              Get found in App Store and Google Play search, turn more visitors into installs, and keep your rankings growing.
              Templates, checklists and a weekly, monthly and quarterly routine you can start this week.
            </p>

            <ol className="mt-8 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {LESSONS.map((lesson, i) => (
                <li key={lesson} className="flex items-baseline gap-3 text-sm text-gray-700">
                  <span className="font-mono text-xs font-medium text-indigo-600">{String(i + 1).padStart(2, "0")}</span>
                  {lesson}
                </li>
              ))}
            </ol>

            <div className="mt-10">
              <PlaybookForm isAuthenticated={isAuthenticated} />
            </div>
          </div>

          {/* Mirrors the PDF's cover: white page, bold black title, lesson
              count and reading time. Hidden on phones to keep the form close. */}
          <div className="hidden justify-center rounded-3xl bg-gradient-to-br from-indigo-50 via-gray-50 to-violet-50 p-10 sm:flex lg:p-14">
            <div
              role="img"
              aria-label="Cover of The App Store Optimization Playbook"
              className="relative flex aspect-[210/297] w-full max-w-sm -rotate-2 flex-col justify-between rounded-md bg-white p-8 shadow-clay-lg ring-1 ring-gray-950/5 sm:p-10"
            >
              <span aria-hidden="true" className="absolute inset-y-0 left-0 w-2 rounded-l-md bg-gradient-to-b from-indigo-500 to-violet-500" />
              <div />
              <div>
                <p className="text-3xl font-bold leading-tight tracking-tight text-gray-950 sm:text-4xl">
                  The App Store Optimization Playbook
                </p>
                <p className="mt-4 text-xs leading-relaxed text-gray-600 sm:text-sm">
                  Get found in App Store and Google Play search, turn more visitors into installs, and keep your rankings growing.
                </p>
                <div className="mt-6 flex gap-8">
                  <div>
                    <p className="text-xl font-bold text-gray-950">7</p>
                    <p className="text-[11px] text-gray-500">lessons</p>
                  </div>
                  <div>
                    <p className="text-xl font-bold text-gray-950">1h 22m</p>
                    <p className="text-[11px] text-gray-500">reading time</p>
                  </div>
                </div>
              </div>
              <p className="text-xs text-gray-500">
                By <span className="font-semibold text-gray-950">AppASO.io</span>
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
