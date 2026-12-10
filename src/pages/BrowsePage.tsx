import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  ITEM_CATEGORIES,
  type AppPage,
  type ItemRecord,
  type PublicUser,
  type ReportType,
} from '../../shared/types.ts';
import { ItemMedia } from '../components/ItemMedia.tsx';
import { api } from '../lib/api.ts';
import { formatFullDate, formatShortDate, getItemStatusMeta, getReportTypeMeta } from '../lib/format.ts';

interface BrowsePageProps {
  user: PublicUser | null;
  initialItemId?: string | null;
  onNavigate: (page: AppPage, query?: string) => void;
}

export function BrowsePage({ user, initialItemId, onNavigate }: BrowsePageProps) {
  const [items, setItems] = useState<ItemRecord[]>([]);
  const [reportType, setReportType] = useState<'all' | ReportType>('all');
  const [category, setCategory] = useState<string>('all');
  const [status, setStatus] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<ItemRecord | null>(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      api
        .listItems({ reportType, category, status, q: query })
        .then((res) => {
          if (!active) return;
          setItems(res.items);
          setError(null);
          if (initialItemId) {
            const match = res.items.find((i) => i.itemId === initialItemId);
            if (match) setSelectedItem(match);
          }
        })
        .catch((err) => {
          if (active) setError(err instanceof Error ? err.message : 'Unable to load catalog.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 150);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [reportType, category, status, query, initialItemId]);

  useEffect(() => {
    if (!selectedItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedItem(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedItem]);

  const resetFilters = () => {
    setReportType('all');
    setCategory('all');
    setStatus('all');
    setQuery('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            Browse campus items
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Search open lost and found reports. Distinguishing private markers are withheld until ownership verification.
          </p>
        </div>
        <p className="font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
          {loading ? 'Loading...' : `${items.length} listing${items.length === 1 ? '' : 's'}`}
        </p>
      </div>

      {/* Filter toolbar with interactive segmented control buttons */}
      <div className="grid grid-cols-1 gap-3 border-y border-slate-800/80 py-4 md:grid-cols-12 md:items-center">
        <div
          role="group"
          aria-label="Filter by report type"
          className="inline-flex rounded-md bg-[#0F1A2E] p-1 md:col-span-3"
        >
          {(['all', 'lost', 'found'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={reportType === option}
              onClick={() => setReportType(option)}
              className={`min-h-9 flex-1 rounded-sm px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                reportType === option
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {option}
            </button>
          ))}
        </div>

        <div className="relative md:col-span-4">
          <label htmlFor="browse-search" className="sr-only">
            Search by title, color, location, or description
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            id="browse-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search item, color, or location..."
            className="block min-h-10 w-full rounded-md border border-slate-800 bg-[#0F1A2E] py-2 pr-3 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="md:col-span-3">
          <label htmlFor="browse-category" className="sr-only">
            Filter by category
          </label>
          <select
            id="browse-category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="block min-h-10 w-full rounded-md border border-slate-800 bg-[#0F1A2E] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All categories</option>
            {ITEM_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <label htmlFor="browse-status" className="sr-only">
            Filter by status
          </label>
          <select
            id="browse-status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="block min-h-10 w-full rounded-md border border-slate-800 bg-[#0F1A2E] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All statuses</option>
            <option value="open">Open</option>
            <option value="matched">Potential match</option>
            <option value="recovered">Recovered</option>
          </select>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </p>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-80 animate-pulse rounded-lg border border-slate-800 bg-[#0F1A2E]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-slate-800 bg-[#0F1A2E] px-6 py-14 text-center">
          <p className="text-base font-semibold text-slate-100">No matching listings found</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-400">
            Adjust your search keywords or filters, or file a new report so the system checks future
            submissions automatically.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-10 rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-[#16233B]"
            >
              Reset Filters
            </button>
            <button
              type="button"
              onClick={() => onNavigate('report-lost')}
              className="min-h-10 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
            >
              Report a Lost Item
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const typeMeta = getReportTypeMeta(item.reportType);
            const statusMeta = getItemStatusMeta(item.status);
            return (
              <article
                key={item.itemId}
                className="flex flex-col overflow-hidden rounded-lg border border-slate-800/90 bg-[#0F1A2E] transition-colors hover:border-slate-700"
              >
                <button
                  type="button"
                  onClick={() => setSelectedItem(item)}
                  className="flex flex-1 flex-col text-left"
                >
                  <ItemMedia
                    src={item.imageUrl}
                    alt={`${typeMeta.label} ${item.itemName}`}
                    category={item.category}
                    title={item.itemName}
                  />
                  <div className="flex flex-1 flex-col p-5">
                    <h2 className="line-clamp-1 text-base font-semibold text-slate-100">
                      {item.itemName}
                    </h2>
                    <p className="mt-1.5 text-xs text-slate-400">
                      <span className={typeMeta.className}>{typeMeta.label}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.category}</span>
                      <span aria-hidden="true"> · </span>
                      <span className={statusMeta.className}>{statusMeta.label}</span>
                    </p>
                    <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-slate-300">
                      {item.description}
                    </p>
                    <div className="mt-auto flex items-center justify-between gap-2 pt-4 text-xs text-slate-400">
                      <span className="truncate">{item.location}</span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatShortDate(item.timestamp)}
                      </span>
                    </div>
                  </div>
                </button>
              </article>
            );
          })}
        </div>
      )}

      {/* Accessible item detail slide-over drawer */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="detail-drawer-title"
        >
          <button
            type="button"
            aria-label="Close item detail"
            className="flex-1"
            onClick={() => setSelectedItem(null)}
          />
          <div className="flex h-full w-full max-w-lg flex-col overflow-y-auto border-l border-slate-800 bg-[#0B1324] p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-slate-400">
                  <span className={getReportTypeMeta(selectedItem.reportType).className}>
                    {getReportTypeMeta(selectedItem.reportType).label}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span className={getItemStatusMeta(selectedItem.status).className}>
                    {getItemStatusMeta(selectedItem.status).label}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono">{selectedItem.itemId}</span>
                </p>
                <h2 id="detail-drawer-title" className="mt-1 text-xl font-bold text-slate-50">
                  {selectedItem.itemName}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Close drawer"
                className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-300 hover:bg-[#16233B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 overflow-hidden rounded-lg border border-slate-800">
              <ItemMedia
                src={selectedItem.imageUrl}
                alt={selectedItem.itemName}
                category={selectedItem.category}
                title={selectedItem.itemName}
              />
            </div>

            <dl className="mt-6 grid grid-cols-2 gap-4 border-y border-slate-800/80 py-4 text-sm">
              <div>
                <dt className="text-xs text-slate-400">Category</dt>
                <dd className="mt-0.5 text-slate-100">{selectedItem.category}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-400">Primary color</dt>
                <dd className="mt-0.5 text-slate-100">{selectedItem.color}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-slate-400">Campus location</dt>
                <dd className="mt-0.5 text-slate-100">{selectedItem.location}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-slate-400">Reported time</dt>
                <dd className="mt-0.5 font-mono text-xs text-slate-200 tabular-nums">
                  {formatFullDate(selectedItem.timestamp)}
                </dd>
              </div>
            </dl>

            <div className="mt-5 space-y-4">
              <div>
                <h3 className="text-xs font-medium text-slate-400">Visible description</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-200">
                  {selectedItem.description}
                </p>
              </div>

              {selectedItem.aiCharacteristics.length > 0 && (
                <div>
                  <h3 className="text-xs font-medium text-slate-400">Recorded traits</h3>
                  <p className="mt-1 text-sm text-slate-300">
                    {selectedItem.aiCharacteristics.join(' · ')}
                  </p>
                </div>
              )}

              {selectedItem.privateDetails ? (
                <div className="rounded-md border border-slate-800 bg-[#0F1A2E] p-4">
                  <h3 className="text-xs font-medium text-blue-400">
                    Private identifying details (visible only to owner &amp; staff)
                  </h3>
                  <p className="mt-1 text-sm text-slate-200">{selectedItem.privateDetails}</p>
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-slate-400">
                  {selectedItem.hasPrivateDetails
                    ? 'Private identifying markers are stored securely on this report and withheld from public view for ownership verification.'
                    : 'Ownership verification is required before any item can be released by campus staff.'}
                </p>
              )}
            </div>

            <div className="mt-auto flex flex-col gap-2.5 pt-8">
              {selectedItem.status !== 'recovered' && (
                <button
                  type="button"
                  onClick={() => {
                    const nextPage: AppPage =
                      selectedItem.reportType === 'found' ? 'report-lost' : 'report-found';
                    setSelectedItem(null);
                    onNavigate(nextPage);
                  }}
                  className="min-h-11 w-full rounded-md bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500"
                >
                  {selectedItem.reportType === 'found'
                    ? 'Think this is yours? File a Lost Report to match'
                    : 'Found this item? Log a Found Report'}
                </button>
              )}
              {user && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedItem(null);
                    onNavigate('matches');
                  }}
                  className="min-h-10 w-full rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-[#0F1A2E]"
                >
                  Check My AI Match Results
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
