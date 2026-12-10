import { useEffect, useState, type FormEvent } from 'react';
import type { AppPage, MatchRecord, PublicUser, VerificationRecord } from '../../shared/types.ts';
import { api, ApiError } from '../lib/api.ts';
import { formatFullDate, getVerificationStatusMeta } from '../lib/format.ts';

interface VerifyPageProps {
  user: PublicUser;
  initialMatchId?: string | null;
  onNavigate: (page: AppPage) => void;
  onClaimSubmitted: () => void;
}

export function VerifyPage({
  user,
  initialMatchId,
  onNavigate,
  onClaimSubmitted,
}: VerifyPageProps) {
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [claims, setClaims] = useState<VerificationRecord[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>(initialMatchId ?? '');
  const [answers, setAnswers] = useState<string[]>([]);
  const [additionalProof, setAdditionalProof] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const loadData = () => {
    setLoading(true);
    Promise.all([api.listMatches(), api.listMyVerifications()])
      .then(([matchRes, claimRes]) => {
        setMatches(matchRes.matches);
        setClaims(claimRes.verifications);

        const eligible = matchRes.matches.filter(
          (m) =>
            (m.lostItem.isOwner || user.role === 'admin') &&
            (m.verificationStatus === 'unverified' || m.verificationStatus === 'rejected')
        );

        const preferred =
          (initialMatchId && eligible.find((m) => m.matchId === initialMatchId)?.matchId) ||
          (selectedMatchId && eligible.find((m) => m.matchId === selectedMatchId)?.matchId) ||
          eligible[0]?.matchId ||
          '';

        setSelectedMatchId(preferred);
      })
      .catch((err) => {
        setFeedback({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Unable to load verification details.',
        });
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMatchId]);

  const claimableMatches = matches.filter(
    (m) =>
      (m.lostItem.isOwner || user.role === 'admin') &&
      (m.verificationStatus === 'unverified' || m.verificationStatus === 'rejected')
  );

  const activeMatch = claimableMatches.find((m) => m.matchId === selectedMatchId) ?? null;

  useEffect(() => {
    if (!activeMatch) {
      setAnswers([]);
      return;
    }
    setAnswers(activeMatch.suggestedQuestions.map(() => ''));
    setAdditionalProof('');
  }, [activeMatch?.matchId]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeMatch) return;
    setFeedback(null);

    if (answers.some((a) => a.trim().length < 2)) {
      setFeedback({ tone: 'error', text: 'Please answer every verification question completely.' });
      return;
    }

    setSubmitting(true);
    try {
      await api.submitVerification({
        matchId: activeMatch.matchId,
        answers: answers.map((a) => a.trim()),
        additionalProof: additionalProof.trim(),
      });
      setFeedback({
        tone: 'success',
        text: 'Your confidential verification answers have been submitted. An administrator will review them against the sealed desk record before authorizing pickup.',
      });
      onClaimSubmitted();
      loadData();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Could not submit verification claim.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-10">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
          Ownership verification
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
          Your responses below are kept strictly confidential and can only be read by you and
          authorized campus administrators. The finder’s withheld notes are never disclosed here.
        </p>
      </div>

      {feedback && (
        <p
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-md border px-4 py-3 text-sm ${
            feedback.tone === 'error'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          {feedback.text}
        </p>
      )}

      {loading ? (
        <div className="h-64 animate-pulse rounded-lg bg-[#0F1A2E]" aria-busy="true" />
      ) : activeMatch ? (
        <section
          aria-labelledby="verify-form-heading"
          className="max-w-3xl rounded-lg border border-slate-800 bg-[#0F1A2E] p-6 sm:p-8"
        >
          <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 id="verify-form-heading" className="text-lg font-semibold text-slate-100">
                Submit private claim
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Potential match score:{' '}
                <span className="font-mono text-blue-400 tabular-nums">
                  {activeMatch.matchScore}/100
                </span>{' '}
                · {activeMatch.foundItem.location}
              </p>
            </div>
            {claimableMatches.length > 1 && (
              <div>
                <label htmlFor="select-claim-match" className="block text-xs text-slate-400">
                  Switch matched item
                </label>
                <select
                  id="select-claim-match"
                  value={selectedMatchId}
                  onChange={(e) => setSelectedMatchId(e.target.value)}
                  className="mt-1 min-h-9 rounded-md border border-slate-700 bg-[#080E1A] px-3 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                >
                  {claimableMatches.map((m) => (
                    <option key={m.matchId} value={m.matchId}>
                      {m.foundItem.itemName} ({m.matchScore}/100)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 border-b border-slate-800/80 pb-5 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs font-medium text-rose-400">Your lost report</p>
              <p className="mt-1 font-medium text-slate-100">{activeMatch.lostItem.itemName}</p>
              <p className="mt-0.5 text-xs text-slate-400">{activeMatch.lostItem.location}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-sky-400">Matched found item</p>
              <p className="mt-1 font-medium text-slate-100">{activeMatch.foundItem.itemName}</p>
              <p className="mt-0.5 text-xs text-slate-400">
                Held marker notes stay hidden until desk review
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            {activeMatch.suggestedQuestions.map((question, idx) => (
              <div key={`${activeMatch.matchId}-q-${idx}`}>
                <label
                  htmlFor={`verify-q-${idx}`}
                  className="block text-sm font-medium leading-snug text-slate-100"
                >
                  <span className="mr-1.5 font-mono text-xs text-blue-400 tabular-nums">
                    0{idx + 1}.
                  </span>
                  {question}
                </label>
                <textarea
                  id={`verify-q-${idx}`}
                  required
                  rows={2}
                  maxLength={400}
                  value={answers[idx] ?? ''}
                  onChange={(e) => {
                    const next = [...answers];
                    next[idx] = e.target.value;
                    setAnswers(next);
                  }}
                  placeholder="Provide specific details only the owner would recognize..."
                  className="mt-2 block w-full rounded-md border border-slate-700 bg-[#080E1A] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            ))}

            <div>
              <label htmlFor="verify-proof" className="block text-sm font-medium text-slate-200">
                Additional proof reference (optional)
              </label>
              <textarea
                id="verify-proof"
                rows={2}
                maxLength={600}
                value={additionalProof}
                onChange={(e) => setAdditionalProof(e.target.value)}
                placeholder="Purchase receipt date, case accessory you still hold, or time window details"
                className="mt-1.5 block w-full rounded-md border border-slate-700 bg-[#080E1A] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('matches')}
                className="min-h-10 rounded-md border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-[#16233B]"
              >
                Back to Matches
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-10 rounded-md bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
              >
                {submitting ? 'Submitting privately...' : 'Submit Confidential Verification'}
              </button>
            </div>
          </form>
        </section>
      ) : (
        <div className="max-w-2xl rounded-lg border border-slate-800 bg-[#0F1A2E] p-6">
          <p className="text-sm font-semibold text-slate-100">
            No unverified lost-item matches awaiting your claim
          </p>
          <p className="mt-1.5 text-sm text-slate-400">
            Ownership verification unlocks when one of your lost-item reports links to a found item
            in AI Match Results.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="mt-4 min-h-9 rounded-md border border-slate-700 px-4 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#16233B]"
          >
            Open AI Match Results
          </button>
        </div>
      )}

      {/* Claimant's historical submissions */}
      <section aria-labelledby="claim-history-heading" className="max-w-3xl">
        <h2
          id="claim-history-heading"
          className="border-b border-slate-800/80 pb-3 text-base font-semibold text-slate-100"
        >
          Your submitted verification claims
        </h2>

        {claims.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">You have not submitted any ownership claims yet.</p>
        ) : (
          <ul className="divide-y divide-slate-800/80">
            {claims.map((claim) => {
              const statusMeta = getVerificationStatusMeta(claim.status);
              return (
                <li key={claim.verificationId} className="py-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-100">
                      {claim.match?.foundItem.itemName ?? claim.matchId}
                    </h3>
                    <span className={`text-xs font-medium ${statusMeta.className}`}>
                      {statusMeta.label}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                    Claim {claim.verificationId} · Submitted {formatFullDate(claim.createdAt)}
                  </p>
                  {claim.reviewerNotes && (
                    <p className="mt-3 rounded-md border border-slate-800 bg-[#0F1A2E] px-3.5 py-2.5 text-xs leading-relaxed text-slate-200">
                      <span className="font-medium text-slate-100">Administrator note:</span>{' '}
                      {claim.reviewerNotes}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
