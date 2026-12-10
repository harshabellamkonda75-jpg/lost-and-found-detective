import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type {
  AppPage,
  ItemRecord,
  MatchRecord,
  NotificationRecord,
  PublicUser,
  VerificationRecord,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  formatShortDate,
  getItemStatusMeta,
  getReportTypeMeta,
  getVerificationStatusMeta,
} from '../lib/format.ts';

interface DashboardPageProps {
  user: PublicUser;
  notifications: NotificationRecord[];
  onMarkRead: (id: string) => void;
  onNavigate: (page: AppPage, query?: string) => void;
}

export function DashboardPage({
  user,
  notifications,
  onMarkRead,
  onNavigate,
}: DashboardPageProps) {
  const [items, setItems] = useState<ItemRecord[]>([]);
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [verifications, setVerifications] = useState<VerificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([api.listMyItems(), api.listMatches(), api.listMyVerifications()])
      .then(([myItems, myMatches, myClaims]) => {
        if (!active) return;
        setItems(myItems.items);
        setMatches(myMatches.matches);
        setVerifications(myClaims.verifications);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load dashboard data.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const unreadAlerts = notifications.filter((n) => !n.isRead);
  const pendingVerifications = verifications.filter((v) => v.status === 'pending_review');

  return (
    <div className="space-y-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            Welcome back, {user.name}
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Track your active filings, review potential match candidates, and follow verification decisions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('report-found')}
            className="min-h-10 rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-[#0F1A2E] whitespace-nowrap shrink-0"
          >
            Report Found Item
          </button>
          <button
            type="button"
            onClick={() => onNavigate('report-lost')}
            className="min-h-10 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            Report Lost Item
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </p>
      )}

      {/* Flat hairline-divided KPI row */}
      <section
        aria-label="Account summary metrics"
        className="grid grid-cols-2 divide-y divide-slate-800/80 rounded-lg border border-slate-800/90 bg-[#0F1A2E] sm:grid-cols-4 sm:divide-x sm:divide-y-0"
      >
        {[
          { label: 'My reports', value: loading ? '—' : items.length, action: () => onNavigate('my-reports') },
          { label: 'Potential matches', value: loading ? '—' : matches.length, action: () => onNavigate('matches') },
          {
            label: 'Pending claims',
            value: loading ? '—' : pendingVerifications.length,
            action: () => onNavigate('verify'),
          },
          { label: 'Unread alerts', value: unreadAlerts.length, action: undefined },
        ].map((stat) => (
          <div key={stat.label} className="p-5">
            <p className="text-xs font-medium text-slate-400">{stat.label}</p>
            <p className="mt-2 font-mono text-2xl font-semibold text-slate-50 tabular-nums">
              {stat.value}
            </p>
            {stat.action && (
              <button
                type="button"
                onClick={stat.action}
                className="mt-2 text-xs font-medium text-blue-400 hover:text-blue-300"
              >
                View all
              </button>
            )}
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Potential matches queue */}
        <section aria-labelledby="dash-matches-heading" className="lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h2 id="dash-matches-heading" className="text-base font-semibold text-slate-100">
              Top potential matches
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('matches')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              <span>Open match results</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {loading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              <div className="h-20 animate-pulse rounded-md bg-[#0F1A2E]" />
              <div className="h-20 animate-pulse rounded-md bg-[#0F1A2E]" />
            </div>
          ) : matches.length === 0 ? (
            <div className="mt-4 rounded-lg border border-slate-800/80 bg-[#0F1A2E] p-6">
              <p className="text-sm font-medium text-slate-200">No potential matches yet</p>
              <p className="mt-1 text-sm text-slate-400">
                When you file a lost or found report, the platform automatically checks open campus
                entries and notifies you here.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('browse')}
                className="mt-4 min-h-9 rounded-md border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#16233B]"
              >
                Browse Campus Catalog
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-800/80">
              {matches.slice(0, 4).map((m) => {
                const statusMeta = getVerificationStatusMeta(m.verificationStatus);
                return (
                  <li key={m.matchId} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-100">
                        {m.lostItem.itemName} ↔ {m.foundItem.itemName}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        <span className="font-mono text-slate-200 tabular-nums">{m.matchScore}/100</span>
                        <span aria-hidden="true"> · </span>
                        <span className={statusMeta.className}>{statusMeta.label}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{m.foundItem.location}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('verify', `matchId=${encodeURIComponent(m.matchId)}`)}
                      className="min-h-9 self-start rounded-md border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:bg-[#16233B] whitespace-nowrap shrink-0 sm:self-auto"
                    >
                      {m.verificationStatus === 'unverified' ? 'Verify Ownership' : 'View Status'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Recent notifications */}
        <section aria-labelledby="dash-alerts-heading" className="lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h2 id="dash-alerts-heading" className="text-base font-semibold text-slate-100">
              Recent notifications
            </h2>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {unreadAlerts.length} unread
            </span>
          </div>

          {notifications.length === 0 ? (
            <p className="mt-4 rounded-lg border border-slate-800/80 bg-[#0F1A2E] p-6 text-sm text-slate-400">
              You are all caught up. Duplicate alerts for the same match are automatically suppressed.
            </p>
          ) : (
            <ul className="divide-y divide-slate-800/80">
              {notifications.slice(0, 5).map((n) => (
                <li key={n.notificationId} className="py-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className={`text-sm font-medium ${n.isRead ? 'text-slate-300' : 'text-white'}`}>
                      {n.title}
                    </p>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                      {formatShortDate(n.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">{n.message}</p>
                  <div className="mt-2 flex items-center gap-4 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        if (!n.isRead) onMarkRead(n.notificationId);
                        onNavigate(
                          n.linkPage,
                          n.linkPage === 'verify' && n.referenceId
                            ? `matchId=${encodeURIComponent(n.referenceId)}`
                            : undefined
                        );
                      }}
                      className="font-medium text-blue-400 hover:text-blue-300"
                    >
                      Open
                    </button>
                    {!n.isRead && (
                      <button
                        type="button"
                        onClick={() => onMarkRead(n.notificationId)}
                        className="text-slate-400 hover:text-slate-200"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent user reports table */}
      <section aria-labelledby="dash-reports-heading">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
          <h2 id="dash-reports-heading" className="text-base font-semibold text-slate-100">
            Your recent reports
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('my-reports')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300"
          >
            Manage reports
          </button>
        </div>

        {loading ? (
          <div className="mt-4 h-28 animate-pulse rounded-md bg-[#0F1A2E]" />
        ) : items.length === 0 ? (
          <div className="mt-4 rounded-lg border border-slate-800/80 bg-[#0F1A2E] p-6">
            <p className="text-sm text-slate-300">You have not filed any reports yet.</p>
            <button
              type="button"
              onClick={() => onNavigate('report-lost')}
              className="mt-3 min-h-9 rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
            >
              File Your First Report
            </button>
          </div>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th scope="col" className="py-3 pr-4">Item</th>
                  <th scope="col" className="px-4 py-3">Type</th>
                  <th scope="col" className="px-4 py-3">Category</th>
                  <th scope="col" className="px-4 py-3">Location</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="py-3 pl-4 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {items.slice(0, 5).map((item) => {
                  const typeMeta = getReportTypeMeta(item.reportType);
                  const statusMeta = getItemStatusMeta(item.status);
                  return (
                    <tr key={item.itemId} className="hover:bg-[#0F1A2E]/60">
                      <td className="py-3 pr-4 font-medium text-slate-100">{item.itemName}</td>
                      <td className={`px-4 py-3 text-xs ${typeMeta.className}`}>{typeMeta.label}</td>
                      <td className="px-4 py-3 text-xs text-slate-300">{item.category}</td>
                      <td className="px-4 py-3 text-xs text-slate-300">{item.location}</td>
                      <td className={`px-4 py-3 text-xs ${statusMeta.className}`}>{statusMeta.label}</td>
                      <td className="py-3 pl-4 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {formatShortDate(item.timestamp)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
