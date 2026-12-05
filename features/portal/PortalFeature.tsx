import {
  MagnifyingGlassIcon,
  DocumentTextIcon,
  ChartBarIcon,
  SparklesIcon,
  GlobeAltIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import PortalEyebrow from "./PortalEyebrow";

const features = [
  {
    name: "Never lose your ranking edge",
    description:
      "Track up to 5,000 keywords across App Store and Google Play, with daily rank checks on Pro and above so you can see every move, up or down.",
    icon: MagnifyingGlassIcon,
  },
  {
    name: "Find the keywords your competitors missed",
    description:
      "See which keywords competitor apps rank for, compare the overlap with yours, and go after the opportunities they haven't capitalized on yet.",
    icon: GlobeAltIcon,
  },
  {
    name: "Turn more searches into installs",
    description:
      "Fine-tune your title, subtitle, description, and keyword field per locale, then preview and benchmark against your category before you publish.",
    icon: DocumentTextIcon,
  },
  {
    name: "Know what's actually driving growth",
    description:
      "See ranking trends, keyword performance, and conversions side by side, filtered by store, locale, and date range, so you always know what's working.",
    icon: ChartBarIcon,
  },
  {
    name: "Know which keywords are worth chasing",
    description:
      "Check volume, difficulty and estimated daily searches for any keyword in any country with Keyword Inspector, and get AI keyword suggestions scored for relevancy and opportunity, so you spend effort where it pays off.",
    icon: SparklesIcon,
  },
  {
    name: "Keep your whole team moving together",
    description:
      "Give everyone a shared workspace with one source of truth. Everyone sees the same data, no spreadsheets required.",
    icon: UsersIcon,
  },
];

export default function PortalFeature() {
  return (
    <section id="features" className="bg-white py-24 sm:py-28">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <PortalEyebrow>Everything you need</PortalEyebrow>
          <h2 className="mt-4 text-4xl font-semibold tracking-tight text-gray-900 sm:text-5xl">
            Full ASO intelligence, one workspace
          </h2>
          <p className="mt-6 text-lg text-gray-600">
            Every feature is scoped to your workspace so your team has a single source of truth across all your apps.
          </p>
        </div>

        <div className="mx-auto mt-16 grid max-w-2xl grid-cols-1 gap-5 sm:mt-20 lg:max-w-none lg:grid-cols-3">
          {features.map((f) => (
            <div
              key={f.name}
              className="group flex flex-col rounded-2xl bg-white p-8 shadow-clay ring-1 ring-black/5 transition-all hover:-translate-y-0.5 hover:shadow-clay-lg hover:ring-indigo-200"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 shadow-clay-sm transition-transform group-hover:scale-105">
                <f.icon className="size-5 text-white" aria-hidden="true" />
              </div>
              <h3 className="mt-6 text-lg font-semibold text-gray-900">{f.name}</h3>
              <p className="mt-3 text-sm leading-6 text-gray-600 flex-1">{f.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
