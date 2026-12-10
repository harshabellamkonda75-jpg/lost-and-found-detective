import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { motion } from 'motion/react';
import type { AppPage, ItemRecord, PublicStats, PublicUser } from '../../shared/types.ts';
import { ItemMedia } from '../components/ItemMedia.tsx';
import { api } from '../lib/api.ts';
import { formatShortDate, getReportTypeMeta } from '../lib/format.ts';

const HERO_IMAGE = '/src/assets/images/hero_campus_desk_1796894721968.jpg';

interface LandingPageProps {
  user: PublicUser | null;
  onNavigate: (page: AppPage, query?: string) => void;
}

const WORKFLOW_STEPS = [
  {
    number: '01.',
    title: 'Submit a report with optional photography',
    detail:
      'Log a misplaced or turned-in item with campus zone, timestamp, and visible traits. Keep distinguishing inside details in a private field withheld from public search.',
  },
  {
    number: '02.',
    title: 'Inspect and compare against open listings',
    detail:
      'Server-side Gemini multimodal analysis extracts item category, color, and surface attributes from uploaded photos without exposing identifying numbers, then scores candidate pairs.',
  },
  {
    number: '03.',
    title: 'Answer private ownership questions',
    detail:
      'A match score highlights a possible overlap rather than proof of ownership. Claimants respond privately to non-leading questions visible only to them and campus administrators.',
  },
  {
    number: '04.',
    title: 'Administrator review and recorded handover',
    detail:
      'Staff compare withheld desk notes against the claimant’s confidential responses before approving pickup and marking both reports recovered in the audit log.',
  },
];

export function LandingPage({ user, onNavigate }: LandingPageProps) {
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [recentItems, setRecentItems] = useState<ItemRecord[]>([]);
  const [heroFailed, setHeroFailed] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api.getPublicStats(), api.listItems({ limit: 4 })])
      .then(([statsData, itemsData]) => {
        if (!active) return;
        setStats(statsData);
        setRecentItems(itemsData.items);
      })
      .catch(() => {
        // Keep page content immediately readable if stats request is transiently unreachable.
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div>
      {/* Hero section: balanced 2-column split with single dominant primary CTA */}
      <section className="mx-auto max-w-[1200px] px-4 pt-10 pb-14 sm:px-6 lg:px-8 lg:pt-16 lg:pb-20">
        <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12 lg:gap-12">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-col justify-center lg:col-span-5"
          >
            <p className="text-sm font-medium text-blue-400">
              Campus and public-space recovery desk
            </p>
            <h1 className="mt-4 text-[clamp(2.25rem,3.8vw,3.35rem)] font-bold leading-[1.08] tracking-tight text-slate-50">
              Return lost belongings faster, with proof before handover.
            </h1>
            <p className="mt-5 max-w-[48ch] text-base leading-relaxed text-slate-300">
              Report missing or found items in minutes. Multimodal image inspection checks open desk
              records automatically, withholds sensitive markers from public view, and routes every
              claim through administrator approval.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-6">
              <button
                type="button"
                onClick={() => onNavigate('report-lost')}
                className="inline-flex min-h-11 items-center gap-2 rounded-md bg-blue-600 px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0"
              >
                <span>Report a Lost Item</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('report-found')}
                className="min-h-11 text-sm font-medium text-slate-200 underline decoration-slate-600 underline-offset-4 transition-colors hover:text-white hover:decoration-blue-400 whitespace-nowrap shrink-0"
              >
                Log a Found Item
              </button>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-7"
          >
            <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-slate-800/90 bg-[#0F1A2E] lg:aspect-auto lg:h-full lg:min-h-[410px]">
              {!heroFailed ? (
                <img
                  src={HERO_IMAGE}
                  alt="University student services recovery desk with catalogued laptop sleeve, leather wallet, and wireless headphones on felt trays"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#0F1A2E] to-[#16233B] p-8 text-center">
                  <p className="text-sm text-slate-300">Central Campus Recovery Desk</p>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#080E1A]/90 via-[#080E1A]/45 to-transparent px-6 pt-16 pb-5">
                <p className="text-xs text-slate-200">
                  Student Services Recovery Desk · Sealed intake with confidential ownership checks
                </p>
              </div>
            </div>
          </motion.div>
        </div>

        {/* Full-width 4-column live desk counts adjacent to hero claim */}
        <div
          aria-label="Current campus recovery counts"
          className="mt-12 grid grid-cols-2 divide-y divide-slate-800/80 border-y border-slate-800/80 sm:grid-cols-4 sm:divide-x sm:divide-y-0"
        >
          {[
            { label: 'Open lost reports', value: stats?.openLostCount ?? '—', note: 'Active campus filings' },
            { label: 'Catalogued found items', value: stats?.openFoundCount ?? '—', note: 'Held for verification' },
            { label: 'Potential matches', value: stats?.activeMatchesCount ?? '—', note: 'Under review or claimable' },
            { label: 'Verified recoveries', value: stats?.recoveredCount ?? '—', note: 'Approved desk handovers' },
          ].map((metric) => (
            <div key={metric.label} className="px-4 py-6 first:pl-0 sm:px-6">
              <p className="font-mono text-3xl font-semibold text-slate-50 tabular-nums">
                {metric.value}
              </p>
              <p className="mt-1.5 text-sm font-medium text-slate-200">{metric.label}</p>
              <p className="mt-0.5 text-xs text-slate-400">{metric.note}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Workflow mechanism section */}
      <section id="how-it-works" className="border-y border-slate-800/80 bg-[#0B1324]">
        <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
              How recovery moves from report to approval
            </h2>
            <p className="mt-3 text-base text-slate-300">
              Every decision leaves a clear record. Automated scoring reduces manual sifting while
              human administrators retain final control over releasing property.
            </p>
          </div>

          <ol className="mt-12 grid grid-cols-1 gap-x-10 gap-y-10 md:grid-cols-2">
            {WORKFLOW_STEPS.map((step) => (
              <li key={step.number} className="border-t border-slate-800 pt-6">
                <h3 className="text-lg font-semibold text-slate-100">
                  <span className="mr-2 font-mono text-sm font-medium text-blue-400 tabular-nums">
                    {step.number}
                  </span>
                  {step.title}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-slate-300">{step.detail}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Recent public desk entries */}
      <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
              Recent public listings
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              Private identifying details, serial numbers, and card contents are omitted from public listings.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('browse')}
            className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-blue-400 transition-colors hover:text-blue-300 whitespace-nowrap shrink-0"
          >
            <span>Browse all items</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {recentItems.map((item) => {
            const typeMeta = getReportTypeMeta(item.reportType);
            return (
              <article
                key={item.itemId}
                className="flex flex-col overflow-hidden rounded-lg border border-slate-800/90 bg-[#0F1A2E] transition-colors hover:border-slate-700"
              >
                <button
                  type="button"
                  onClick={() => onNavigate('browse', `item=${encodeURIComponent(item.itemId)}`)}
                  className="flex flex-1 flex-col text-left"
                >
                  <ItemMedia
                    src={item.imageUrl}
                    alt={`${typeMeta.label} ${item.itemName} near ${item.location}`}
                    category={item.category}
                    title={item.itemName}
                  />
                  <div className="flex flex-1 flex-col p-4">
                    <h3 className="line-clamp-1 text-base font-semibold text-slate-100">
                      {item.itemName}
                    </h3>
                    <p className="mt-1.5 text-xs text-slate-400">
                      <span className={typeMeta.className}>{typeMeta.label}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.category}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">{formatShortDate(item.timestamp)}</span>
                    </p>
                    <p className="mt-2.5 line-clamp-2 text-sm leading-relaxed text-slate-300">
                      {item.description}
                    </p>
                    <p className="mt-auto pt-3 text-xs text-slate-400 truncate">{item.location}</p>
                  </div>
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* Final safeguard & action band */}
      <section className="border-t border-slate-800/80 bg-[#0B1324]">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-14 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
          <div className="max-w-xl">
            <h2 className="text-xl font-bold tracking-tight text-slate-50 sm:text-2xl">
              Missing something on campus today?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              Create a student account to track active filings, receive match notifications without
              duplicate alerts, and verify ownership privately.
            </p>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate(user ? 'dashboard' : 'auth')}
              className="min-h-11 rounded-md bg-blue-600 px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              {user ? 'Open Dashboard' : 'Create Student Account'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
