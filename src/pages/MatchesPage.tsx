import { useEffect, useState } from 'react';
import { RefreshCw, ScanSearch } from 'lucide-react';
import type { AppPage, MatchRecord, PublicUser } from '../../shared/types.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { ItemMedia } from '../components/ItemMedia.tsx';
import { api, ApiError } from '../lib/api.ts';
import { formatShortDate, getVerificationStatusMeta } from '../lib/format.ts';

interface MatchesPageProps {
  user: PublicUser;
  onNavigate: (page: AppPage, query?: string) => void;
  onRefreshNotifications: () => void;
}

export function MatchesPage({ user, onNavigate, onRefreshNotifications }: MatchesPageProps) {
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [dismissTarget, setDismissTarget] = useState<MatchRecord | null>(null);
  const [busyDismiss, setBusyDismiss] = useState(false);

  const loadMatches = () => {
    setLoading(true);
    api
      .listMatches()
      .then((res) => {
        setMatches(res.matches);
        setAiConfigured(res.aiConfigured);
      })
      .catch((err) => {
        setStatusNotice({
          tone: 'warning',
          text: err instanceof Error ? err.message : 'Unable to load match results.',
        });
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadMatches();
  }, []);

  const handleScan = async (requireGemini: boolean) => {
    setScanning(true);
    setStatusNotice(null);
    try {
      const { run } = await api.runMatchScan(requireGemini);
      setStatusNotice({
        tone: run.available ? 'info' : 'warning',
        text: run.message,
      });
      loadMatches();
      onRefreshNotifications();
    } catch (err) {
      setStatusNotice({
        tone: 'warning',
        text: err instanceof ApiError ? err.message : 'Match scan could not complete.',
      });
    } finally {
      setScanning(false);
    }
  };

  const handleDismiss = async () => {
    if (!dismissTarget) return;
    setBusyDismiss(true);
    try {
      await api.dismissMatch(dismissTarget.matchId);
      setMatches((prev) => prev.filter((m) => m.matchId !== dismissTarget.matchId));
      setDismissTarget(null);
    } catch (err) {
      setStatusNotice({
        tone: 'warning',
        text: err instanceof ApiError ? err.message : 'Unable to dismiss match.',
      });
      setDismissTarget(null);
    } finally {
      setBusyDismiss(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            AI match results
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
            Scores compare category, color, visible characteristics, description overlap, campus
            location, and timing. Match scores reflect a potential match only—never proof of
            ownership.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={scanning}
            onClick={() => handleScan(false)}
            className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#0F1A2E] disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{scanning ? 'Scanning...' : 'Refresh Matches'}</span>
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={() => handleScan(true)}
            className="inline-flex min-h-10 items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-60 whitespace-nowrap"
          >
            <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Run Gemini Scan</span>
          </button>
        </div>
      </div>

      {!loading && !aiConfigured && !statusNotice && (
        <p className="rounded-md border border-slate-800 bg-[#0F1A2E] px-4 py-3 text-xs leading-relaxed text-slate-300">
          GEMINI_API_KEY is not configured in Settings &gt; Secrets on this environment, so candidate
          pairs currently display transparent attribute-rule scores labeled as AI pending. Attach a
          Gemini key and choose Run Gemini Scan to score with multimodal vision.
        </p>
      )}

      {statusNotice && (
        <p
          role={statusNotice.tone === 'warning' ? 'alert' : 'status'}
          className={`rounded-md border px-4 py-3 text-sm ${
            statusNotice.tone === 'warning'
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              : 'border-blue-500/40 bg-blue-500/10 text-blue-200'
          }`}
        >
          {statusNotice.text}
        </p>
      )}

      {loading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="h-56 animate-pulse rounded-lg bg-[#0F1A2E]" />
          <div className="h-56 animate-pulse rounded-lg bg-[#0F1A2E]" />
        </div>
      ) : matches.length === 0 ? (
        <div className="rounded-lg border border-slate-800 bg-[#0F1A2E] px-6 py-14 text-center">
          <p className="text-base font-semibold text-slate-100">No potential matches detected</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-400">
            Submit a lost or found report matching an open desk entry to see ranked explanations and
            start ownership verification.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('report-lost')}
              className="min-h-10 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
            >
              Report Lost Item
            </button>
            <button
              type="button"
              onClick={() => onNavigate('browse')}
              className="min-h-10 rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-[#16233B]"
            >
              Browse Public Items
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {matches.map((match) => {
            const statusMeta = getVerificationStatusMeta(match.verificationStatus);
            const canClaim =
              (match.lostItem.isOwner || user.role === 'admin') &&
              (match.verificationStatus === 'unverified' || match.verificationStatus === 'rejected');

            return (
              <article
                key={match.matchId}
                className="rounded-lg border border-slate-800 bg-[#0F1A2E] p-6"
              >
                <div className="flex flex-col gap-3 border-b border-slate-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs text-slate-400">
                      <span className="font-mono text-slate-200 tabular-nums">{match.matchId}</span>
                      <span aria-hidden="true"> · </span>
                      <span className={statusMeta.className}>{statusMeta.label}</span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        {match.scoringMethod === 'gemini'
                          ? 'Gemini multimodal'
                          : 'Attribute rules · AI pending'}
                      </span>
                    </p>
                    <h2 className="mt-1 text-lg font-semibold text-slate-50">
                      {match.lostItem.itemName} ↔ {match.foundItem.itemName}
                    </h2>
                  </div>

                  <div className="sm:text-right shrink-0">
                    <p className="font-mono text-2xl font-semibold text-blue-400 tabular-nums">
                      {match.matchScore}
                      <span className="text-sm font-normal text-slate-400"> / 100</span>
                    </p>
                    <p className="text-[11px] text-slate-400">Potential match indicator</p>
                  </div>
                </div>

                {/* Side-by-side comparison without nested card boxes */}
                <div className="mt-5 grid grid-cols-1 gap-6 divide-y divide-slate-800/80 md:grid-cols-2 md:divide-x md:divide-y-0">
                  <div className="flex gap-4 md:pr-6">
                    <div className="w-24 overflow-hidden rounded-md shrink-0">
                      <ItemMedia
                        src={match.lostItem.imageUrl}
                        alt={`Lost item: ${match.lostItem.itemName}`}
                        category={match.lostItem.category}
                        title={match.lostItem.itemName}
                        className="aspect-square w-24"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-rose-400">Lost report</p>
                      <h3 className="mt-0.5 text-sm font-semibold text-slate-100">
                        {match.lostItem.itemName}
                      </h3>
                      <p className="mt-1 text-xs text-slate-400">
                        {match.lostItem.color} · {match.lostItem.location} ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatShortDate(match.lostItem.timestamp)}
                        </span>
                      </p>
                      <p className="mt-2 text-xs leading-relaxed text-slate-300">
                        {match.lostItem.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex gap-4 pt-5 md:pt-0 md:pl-6">
                    <div className="w-24 overflow-hidden rounded-md shrink-0">
                      <ItemMedia
                        src={match.foundItem.imageUrl}
                        alt={`Found item: ${match.foundItem.itemName}`}
                        category={match.foundItem.category}
                        title={match.foundItem.itemName}
                        className="aspect-square w-24"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-sky-400">Found report</p>
                      <h3 className="mt-0.5 text-sm font-semibold text-slate-100">
                        {match.foundItem.itemName}
                      </h3>
                      <p className="mt-1 text-xs text-slate-400">
                        {match.foundItem.color} · {match.foundItem.location} ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatShortDate(match.foundItem.timestamp)}
                        </span>
                      </p>
                      <p className="mt-2 text-xs leading-relaxed text-slate-300">
                        {match.foundItem.description}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Evidence-based explanation */}
                <div className="mt-5 border-t border-slate-800/80 pt-4">
                  <h3 className="text-xs font-medium text-slate-400">Why these reports were linked</h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-200">
                    {match.matchReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 flex flex-col gap-3 border-t border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-slate-400">
                    Final release always requires confidential verification and administrator approval.
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    {match.verificationStatus !== 'approved' && (
                      <button
                        type="button"
                        onClick={() => setDismissTarget(match)}
                        className="min-h-9 rounded-md border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-[#16233B] whitespace-nowrap"
                      >
                        Not a Match
                      </button>
                    )}
                    {canClaim ? (
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate('verify', `matchId=${encodeURIComponent(match.matchId)}`)
                        }
                        className="min-h-9 rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 whitespace-nowrap"
                      >
                        Verify Ownership
                      </button>
                    ) : match.verificationStatus === 'pending_review' ? (
                      <button
                        type="button"
                        onClick={() => onNavigate(user.role === 'admin' ? 'admin' : 'verify')}
                        className="min-h-9 rounded-md border border-slate-700 px-4 py-1.5 text-xs font-medium text-sky-400 hover:bg-[#16233B] whitespace-nowrap"
                      >
                        {user.role === 'admin' ? 'Review in Admin Queue' : 'View Submitted Claim'}
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(dismissTarget)}
        title="Dismiss this potential match?"
        description="It will be hidden from your active match queue. Your original lost or found reports stay open."
        confirmLabel="Dismiss Match"
        busy={busyDismiss}
        onCancel={() => setDismissTarget(null)}
        onConfirm={handleDismiss}
      />
    </div>
  );
}
