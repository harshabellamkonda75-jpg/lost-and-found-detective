import { useEffect, useState } from 'react';
import {
  CAMPUS_LOCATIONS,
  type AppPage,
  type AuditLogRecord,
  type ItemRecord,
  type PublicUser,
  type RecoveryRecord,
  type UserRole,
  type VerificationRecord,
} from '../../shared/types.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { api, ApiError } from '../lib/api.ts';
import {
  formatFullDate,
  formatShortDate,
  getItemStatusMeta,
  getRecoveryStatusMeta,
  getReportTypeMeta,
  getVerificationStatusMeta,
} from '../lib/format.ts';

type AdminTab = 'verifications' | 'recoveries' | 'reports' | 'users' | 'audit';

interface AdminPageProps {
  user: PublicUser;
  onNavigate: (page: AppPage) => void;
  onRefreshNotifications: () => void;
}

export function AdminPage({ user, onNavigate, onRefreshNotifications }: AdminPageProps) {
  const [tab, setTab] = useState<AdminTab>('verifications');
  const [overview, setOverview] = useState<{
    totalUsers: number;
    totalReports: number;
    openReports: number;
    pendingVerifications: number;
    recoveredItems: number;
  } | null>(null);
  const [verifications, setVerifications] = useState<VerificationRecord[]>([]);
  const [recoveries, setRecoveries] = useState<RecoveryRecord[]>([]);
  const [reports, setReports] = useState<ItemRecord[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  // Per-claim inline review state keyed by verificationId
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [locationById, setLocationById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteReport, setDeleteReport] = useState<ItemRecord | null>(null);

  const loadAll = () => {
    if (user.role !== 'admin') return;
    setLoading(true);
    Promise.all([
      api.adminOverview(),
      api.adminVerifications(),
      api.adminRecoveries(),
      api.listItems({ limit: 100 }),
      api.adminUsers(),
      api.adminAuditLogs(),
    ])
      .then(([ov, ver, rec, rep, usr, aud]) => {
        setOverview(ov.stats);
        setVerifications(ver.verifications);
        setRecoveries(rec.recoveries);
        setReports(rep.items);
        setUsers(usr.users);
        setAuditLogs(aud.logs);
      })
      .catch((err) => {
        setBanner({
          tone: 'error',
          text: err instanceof ApiError ? err.message : 'Unable to load administrator console.',
        });
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.role]);

  if (user.role !== 'admin') {
    return (
      <div className="max-w-lg rounded-lg border border-slate-800 bg-[#0F1A2E] p-8">
        <h1 className="text-xl font-bold text-slate-100">Administrator access required</h1>
        <p className="mt-2 text-sm text-slate-300">
          Your current account uses the Student role. Server permissions block access to
          verification review queues, recovery approvals, and user role controls.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="mt-6 min-h-10 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  const handleApprove = async (verificationId: string, markRecoveredImmediately: boolean) => {
    setBusyId(verificationId);
    setBanner(null);
    try {
      const handoverLocation =
        locationById[verificationId]?.trim() || 'Student Services Recovery Desk';
      const reviewerNotes = notesById[verificationId]?.trim() || '';
      await api.adminApproveRecovery({
        verificationId,
        handoverLocation,
        reviewerNotes,
        markRecoveredImmediately,
      });
      setBanner({
        tone: 'info',
        text: markRecoveredImmediately
          ? 'Claim approved and both linked reports marked recovered.'
          : 'Claim approved for desk pickup. Claimant has been notified.',
      });
      loadAll();
      onRefreshNotifications();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Could not approve verification claim.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (verificationId: string) => {
    const reviewerNotes = notesById[verificationId]?.trim() ?? '';
    if (reviewerNotes.length < 5) {
      setBanner({
        tone: 'error',
        text: 'Enter a short reviewer explanation (at least 5 characters) before rejecting a claim.',
      });
      return;
    }
    setBusyId(verificationId);
    setBanner(null);
    try {
      await api.adminRejectRecovery({ verificationId, reviewerNotes });
      setBanner({ tone: 'info', text: 'Claim declined and feedback sent to the claimant.' });
      loadAll();
      onRefreshNotifications();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Could not reject verification claim.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCompleteHandover = async (recoveryId: string) => {
    setBusyId(recoveryId);
    setBanner(null);
    try {
      await api.adminCompleteRecovery(recoveryId);
      setBanner({ tone: 'info', text: 'Pickup completed and items marked recovered.' });
      loadAll();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update recovery status.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRoleToggle = async (target: PublicUser) => {
    const nextRole: UserRole = target.role === 'admin' ? 'student' : 'admin';
    setBusyId(target.userId);
    setBanner(null);
    try {
      await api.adminUpdateUserRole(target.userId, nextRole);
      setBanner({
        tone: 'info',
        text: `Updated ${target.name} to ${nextRole === 'admin' ? 'Administrator' : 'Student'}.`,
      });
      loadAll();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update account role.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteReport = async () => {
    if (!deleteReport) return;
    setBusyId(deleteReport.itemId);
    try {
      await api.deleteItem(deleteReport.itemId);
      setDeleteReport(null);
      setBanner({ tone: 'info', text: 'Report removed from the campus catalog.' });
      loadAll();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Could not delete report.',
      });
      setDeleteReport(null);
    } finally {
      setBusyId(null);
    }
  };

  const tabs: Array<{ id: AdminTab; label: string }> = [
    {
      id: 'verifications',
      label: `Verification Queue (${overview?.pendingVerifications ?? 0})`,
    },
    { id: 'recoveries', label: 'Recovery Ledger' },
    { id: 'reports', label: 'All Reports' },
    { id: 'users', label: 'Users & Roles' },
    { id: 'audit', label: 'Activity Log' },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
          Administrator dashboard
        </h1>
        <p className="mt-1.5 text-sm text-slate-400">
          Compare confidential claimant proofs against withheld intake notes, approve desk handovers,
          and govern user permissions.
        </p>
      </div>

      {/* KPI overview bar */}
      <section
        aria-label="Administrator summary counts"
        className="grid grid-cols-2 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0F1A2E] sm:grid-cols-5 sm:divide-x sm:divide-y-0"
      >
        {[
          { label: 'Pending reviews', value: overview?.pendingVerifications ?? '—' },
          { label: 'Open reports', value: overview?.openReports ?? '—' },
          { label: 'Total filings', value: overview?.totalReports ?? '—' },
          { label: 'Recovered items', value: overview?.recoveredItems ?? '—' },
          { label: 'Registered users', value: overview?.totalUsers ?? '—' },
        ].map((kpi) => (
          <div key={kpi.label} className="p-4 sm:p-5">
            <p className="text-xs text-slate-400">{kpi.label}</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-50 tabular-nums">
              {kpi.value}
            </p>
          </div>
        ))}
      </section>

      {banner && (
        <p
          role={banner.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-md border px-4 py-3 text-sm ${
            banner.tone === 'error'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          {banner.text}
        </p>
      )}

      {/* Sub-navigation tabs */}
      <div
        role="tablist"
        aria-label="Administrator console sections"
        className="flex gap-1 overflow-x-auto border-b border-slate-800 pb-px"
      >
        {tabs.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`min-h-10 border-b-2 px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-blue-500 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="h-56 animate-pulse rounded-lg bg-[#0F1A2E]" aria-busy="true" />
      ) : tab === 'verifications' ? (
        verifications.length === 0 ? (
          <p className="rounded-lg border border-slate-800 bg-[#0F1A2E] p-8 text-center text-sm text-slate-400">
            No ownership verification claims have been submitted yet.
          </p>
        ) : (
          <div className="space-y-6">
            {verifications.map((ver) => {
              const statusMeta = getVerificationStatusMeta(ver.status);
              const pending = ver.status === 'pending_review';
              return (
                <article
                  key={ver.verificationId}
                  className="rounded-lg border border-slate-800 bg-[#0F1A2E] p-6"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800 pb-4">
                    <div>
                      <p className="text-xs text-slate-400">
                        <span className="font-mono text-slate-300">{ver.verificationId}</span>
                        <span aria-hidden="true"> · </span>
                        <span className={statusMeta.className}>{statusMeta.label}</span>
                        <span aria-hidden="true"> · </span>
                        <span>
                          Claimant: {ver.claimantName}
                          {ver.claimantEmail ? ` (${ver.claimantEmail})` : ''}
                        </span>
                      </p>
                      <h2 className="mt-1 text-lg font-semibold text-slate-50">
                        {ver.match
                          ? `${ver.match.lostItem.itemName} ↔ ${ver.match.foundItem.itemName}`
                          : ver.matchId}
                      </h2>
                    </div>
                    {ver.match && (
                      <p className="font-mono text-sm text-blue-400 tabular-nums">
                        Match indicator: {ver.match.matchScore}/100
                      </p>
                    )}
                  </div>

                  {/* Confidential side-by-side private records */}
                  {ver.match && (
                    <div className="mt-5 grid grid-cols-1 gap-5 border-b border-slate-800/80 pb-5 text-sm md:grid-cols-2">
                      <div>
                        <p className="text-xs font-medium text-rose-400">
                          Owner’s withheld lost-report note
                        </p>
                        <p className="mt-1.5 text-slate-200">
                          {ver.match.lostItem.privateDetails || 'No private note provided on lost report.'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-sky-400">
                          Finder / desk withheld found-report note
                        </p>
                        <p className="mt-1.5 text-slate-200">
                          {ver.match.foundItem.privateDetails || 'No private note provided on found report.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Confidential Q&A */}
                  <div className="mt-5 space-y-3">
                    <h3 className="text-xs font-medium text-slate-400">
                      Confidential verification responses
                    </h3>
                    <dl className="space-y-3 text-sm">
                      {ver.questions.map((q, idx) => (
                        <div key={`${ver.verificationId}-${idx}`}>
                          <dt className="text-xs text-slate-400">
                            {idx + 1}. {q}
                          </dt>
                          <dd className="mt-0.5 text-slate-100">{ver.answers[idx] ?? '—'}</dd>
                        </div>
                      ))}
                      {ver.additionalProof && (
                        <div>
                          <dt className="text-xs text-slate-400">Additional proof reference</dt>
                          <dd className="mt-0.5 text-slate-100">{ver.additionalProof}</dd>
                        </div>
                      )}
                    </dl>
                  </div>

                  {pending ? (
                    <div className="mt-6 space-y-4 border-t border-slate-800/80 pt-5">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor={`loc-${ver.verificationId}`}
                            className="block text-xs font-medium text-slate-300"
                          >
                            Handover desk location
                          </label>
                          <select
                            id={`loc-${ver.verificationId}`}
                            value={locationById[ver.verificationId] ?? 'Student Services Recovery Desk'}
                            onChange={(e) =>
                              setLocationById((prev) => ({
                                ...prev,
                                [ver.verificationId]: e.target.value,
                              }))
                            }
                            className="mt-1 min-h-10 w-full rounded-md border border-slate-700 bg-[#080E1A] px-3 py-2 text-sm text-slate-100"
                          >
                            {CAMPUS_LOCATIONS.map((loc) => (
                              <option key={loc} value={loc}>
                                {loc}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label
                            htmlFor={`note-${ver.verificationId}`}
                            className="block text-xs font-medium text-slate-300"
                          >
                            Reviewer decision notes (required to decline)
                          </label>
                          <input
                            id={`note-${ver.verificationId}`}
                            type="text"
                            value={notesById[ver.verificationId] ?? ''}
                            onChange={(e) =>
                              setNotesById((prev) => ({
                                ...prev,
                                [ver.verificationId]: e.target.value,
                              }))
                            }
                            placeholder="Record matching mark confirmed or missing detail..."
                            className="mt-1 min-h-10 w-full rounded-md border border-slate-700 bg-[#080E1A] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2.5">
                        <button
                          type="button"
                          disabled={busyId === ver.verificationId}
                          onClick={() => handleReject(ver.verificationId)}
                          className="min-h-10 rounded-md border border-rose-500/40 px-4 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/10 disabled:opacity-50 whitespace-nowrap"
                        >
                          Decline Claim
                        </button>
                        <button
                          type="button"
                          disabled={busyId === ver.verificationId}
                          onClick={() => handleApprove(ver.verificationId, false)}
                          className="min-h-10 rounded-md border border-slate-700 px-4 py-2 text-xs font-medium text-slate-100 hover:bg-[#16233B] disabled:opacity-50 whitespace-nowrap"
                        >
                          Approve for Pickup
                        </button>
                        <button
                          type="button"
                          disabled={busyId === ver.verificationId}
                          onClick={() => handleApprove(ver.verificationId, true)}
                          className="min-h-10 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
                        >
                          Approve &amp; Mark Recovered
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-5 border-t border-slate-800/80 pt-3 text-xs text-slate-400">
                      Reviewed by {ver.reviewerName ?? 'Administrator'} on{' '}
                      <span className="font-mono tabular-nums">
                        {ver.reviewedAt ? formatFullDate(ver.reviewedAt) : '—'}
                      </span>
                      {ver.reviewerNotes ? ` · "${ver.reviewerNotes}"` : ''}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : tab === 'recoveries' ? (
        recoveries.length === 0 ? (
          <p className="rounded-lg border border-slate-800 bg-[#0F1A2E] p-8 text-center text-sm text-slate-400">
            No approved recoveries recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th scope="col" className="py-3 pr-4">Item</th>
                  <th scope="col" className="px-4 py-3">Claimant</th>
                  <th scope="col" className="px-4 py-3">Handover desk</th>
                  <th scope="col" className="px-4 py-3">Approved by</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="py-3 pl-4 text-right">Date / Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {recoveries.map((rec) => {
                  const meta = getRecoveryStatusMeta(rec.recoveryStatus);
                  return (
                    <tr key={rec.recoveryId}>
                      <td className="py-3 pr-4 font-medium text-slate-100">{rec.foundItemName}</td>
                      <td className="px-4 py-3 text-xs text-slate-300">{rec.claimantName}</td>
                      <td className="px-4 py-3 text-xs text-slate-300">{rec.handoverLocation}</td>
                      <td className="px-4 py-3 text-xs text-slate-300">{rec.approvedByName}</td>
                      <td className={`px-4 py-3 text-xs ${meta.className}`}>{meta.label}</td>
                      <td className="py-3 pl-4 text-right whitespace-nowrap">
                        {rec.recoveryStatus === 'approved_for_pickup' ? (
                          <button
                            type="button"
                            disabled={busyId === rec.recoveryId}
                            onClick={() => handleCompleteHandover(rec.recoveryId)}
                            className="min-h-8 rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-500"
                          >
                            Confirm Recovered
                          </button>
                        ) : (
                          <span className="font-mono text-xs text-slate-400 tabular-nums">
                            {formatShortDate(rec.recoveredAt)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'reports' ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                <th scope="col" className="py-3 pr-4">Item</th>
                <th scope="col" className="px-4 py-3">Type</th>
                <th scope="col" className="px-4 py-3">Reporter</th>
                <th scope="col" className="px-4 py-3">Location</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="py-3 pl-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {reports.map((item) => {
                const tMeta = getReportTypeMeta(item.reportType);
                const sMeta = getItemStatusMeta(item.status);
                return (
                  <tr key={item.itemId}>
                    <td className="py-3 pr-4 font-medium text-slate-100">{item.itemName}</td>
                    <td className={`px-4 py-3 text-xs ${tMeta.className}`}>{tMeta.label}</td>
                    <td className="px-4 py-3 text-xs text-slate-300">{item.reporterName}</td>
                    <td className="px-4 py-3 text-xs text-slate-300">{item.location}</td>
                    <td className={`px-4 py-3 text-xs ${sMeta.className}`}>{sMeta.label}</td>
                    <td className="py-3 pl-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setDeleteReport(item)}
                        className="text-xs font-medium text-rose-400 hover:text-rose-300"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : tab === 'users' ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                <th scope="col" className="py-3 pr-4">Name</th>
                <th scope="col" className="px-4 py-3">Email</th>
                <th scope="col" className="px-4 py-3">Role</th>
                <th scope="col" className="px-4 py-3">Joined</th>
                <th scope="col" className="py-3 pl-4 text-right">Access control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {users.filter((u) => !u.isSystemProfile).map((account) => (
                <tr key={account.userId}>
                  <td className="py-3 pr-4 font-medium text-slate-100">{account.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-300">{account.email}</td>
                  <td className="px-4 py-3 text-xs capitalize text-slate-200">{account.role}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-400 tabular-nums">
                    {formatShortDate(account.createdAt)}
                  </td>
                  <td className="py-3 pl-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      disabled={busyId === account.userId}
                      onClick={() => handleRoleToggle(account)}
                      className="min-h-8 rounded-md border border-slate-700 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-[#16233B] disabled:opacity-50"
                    >
                      {account.role === 'admin' ? 'Set Student' : 'Grant Admin'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                <th scope="col" className="py-3 pr-4">Timestamp</th>
                <th scope="col" className="px-4 py-3">Actor</th>
                <th scope="col" className="px-4 py-3">Event</th>
                <th scope="col" className="py-3 pl-4">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {auditLogs.map((entry) => (
                <tr key={entry.auditId}>
                  <td className="py-3 pr-4 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                    {formatShortDate(entry.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-200 whitespace-nowrap">
                    {entry.actorName}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-blue-400 whitespace-nowrap">
                    {entry.action}
                  </td>
                  <td className="py-3 pl-4 text-xs text-slate-300">{entry.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteReport)}
        title="Remove catalog report?"
        description={
          deleteReport
            ? `Permanently delete "${deleteReport.itemName}" and its associated unverified matches from the database.`
            : ''
        }
        confirmLabel="Remove Report"
        destructive
        busy={Boolean(deleteReport && busyId === deleteReport.itemId)}
        onCancel={() => setDeleteReport(null)}
        onConfirm={handleDeleteReport}
      />
    </div>
  );
}
