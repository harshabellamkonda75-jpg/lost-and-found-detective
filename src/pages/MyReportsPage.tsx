import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { AppPage, ItemRecord, ReportType } from '../../shared/types.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { ItemMedia } from '../components/ItemMedia.tsx';
import { api, ApiError } from '../lib/api.ts';
import { formatShortDate, getItemStatusMeta, getReportTypeMeta } from '../lib/format.ts';

interface MyReportsPageProps {
  onNavigate: (page: AppPage, query?: string) => void;
}

export function MyReportsPage({ onNavigate }: MyReportsPageProps) {
  const [items, setItems] = useState<ItemRecord[]>([]);
  const [filter, setFilter] = useState<'all' | ReportType>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState<ItemRecord | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editPrivate, setEditPrivate] = useState('');
  const [editStatus, setEditStatus] = useState<'open' | 'closed'>('open');
  const [savingEdit, setSavingEdit] = useState(false);

  const [deleting, setDeleting] = useState<ItemRecord | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const loadItems = () => {
    setLoading(true);
    api
      .listMyItems()
      .then((res) => {
        setItems(res.items);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load your reports.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadItems();
  }, []);

  const openEdit = (item: ItemRecord) => {
    setEditing(item);
    setEditTitle(item.itemName);
    setEditLocation(item.location);
    setEditDescription(item.description);
    setEditPrivate(item.privateDetails ?? '');
    setEditStatus(item.status === 'closed' ? 'closed' : 'open');
    setError(null);
  };

  const handleSaveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    setError(null);
    try {
      const payload: Parameters<typeof api.updateItem>[1] = {
        itemName: editTitle.trim(),
        location: editLocation.trim(),
        description: editDescription.trim(),
        privateDetails: editPrivate.trim(),
      };
      if (editing.status !== 'recovered') {
        payload.status = editStatus;
      }
      const { item: updated } = await api.updateItem(editing.itemId, payload);
      setItems((prev) => prev.map((row) => (row.itemId === updated.itemId ? updated : row)));
      setEditing(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update report.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleting) return;
    setBusyDelete(true);
    setError(null);
    try {
      await api.deleteItem(deleting.itemId);
      setItems((prev) => prev.filter((row) => row.itemId !== deleting.itemId));
      setDeleting(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove report.');
      setDeleting(null);
    } finally {
      setBusyDelete(false);
    }
  };

  const filtered = filter === 'all' ? items : items.filter((item) => item.reportType === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">My reports</h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Update location notes, refine private identifying markers, or withdraw open filings.
          </p>
        </div>

        <div role="group" aria-label="Filter your reports" className="inline-flex rounded-md bg-[#0F1A2E] p-1 self-start sm:self-auto">
          {(['all', 'lost', 'found'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
              className={`min-h-9 rounded-sm px-3.5 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                filter === option ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </p>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-lg bg-[#0F1A2E]" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-slate-800 bg-[#0F1A2E] px-6 py-14 text-center">
          <p className="text-base font-semibold text-slate-100">
            {filter === 'all' ? 'No reports filed yet' : `No ${filter} reports filed yet`}
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-400">
            Submit a report to add it to the campus recovery desk and trigger automated cross-report matching.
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
              onClick={() => onNavigate('report-found')}
              className="min-h-10 rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-[#16233B]"
            >
              Report Found Item
            </button>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-slate-800/80 border-y border-slate-800/80">
          {filtered.map((item) => {
            const typeMeta = getReportTypeMeta(item.reportType);
            const statusMeta = getItemStatusMeta(item.status);
            return (
              <li
                key={item.itemId}
                className="flex flex-col gap-4 py-5 sm:flex-row sm:items-start"
              >
                <div className="w-full overflow-hidden rounded-md border border-slate-800 sm:w-32 shrink-0">
                  <ItemMedia
                    src={item.imageUrl}
                    alt={item.itemName}
                    category={item.category}
                    title={item.itemName}
                  />
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold text-slate-100">{item.itemName}</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    <span className={typeMeta.className}>{typeMeta.label}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{item.category}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{item.color}</span>
                    <span aria-hidden="true"> · </span>
                    <span className={statusMeta.className}>{statusMeta.label}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">{formatShortDate(item.timestamp)}</span>
                  </p>
                  <p className="mt-2 text-sm text-slate-300">{item.description}</p>
                  <p className="mt-1.5 text-xs text-slate-400">Location: {item.location}</p>
                  {item.privateDetails && (
                    <p className="mt-1.5 text-xs text-slate-400">
                      Private note saved (visible only to you and administrators).
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {item.status === 'matched' && (
                    <button
                      type="button"
                      onClick={() => onNavigate('matches')}
                      className="min-h-9 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 whitespace-nowrap"
                    >
                      View Match
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(item)}
                    className="min-h-9 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#0F1A2E] whitespace-nowrap"
                  >
                    Edit
                  </button>
                  {item.status !== 'recovered' && (
                    <button
                      type="button"
                      onClick={() => setDeleting(item)}
                      className="min-h-9 rounded-md border border-slate-800 px-3 py-1.5 text-xs font-medium text-rose-400 hover:bg-rose-500/10 whitespace-nowrap"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Edit report modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-report-title"
        >
          <div className="w-full max-w-lg rounded-lg border border-slate-700/80 bg-[#0F1A2E] p-6">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 id="edit-report-title" className="text-lg font-semibold text-slate-100">
                Edit report
              </h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Close edit modal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-400 hover:bg-[#16233B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="edit-name" className="block text-xs font-medium text-slate-300">
                  Item title
                </label>
                <input
                  id="edit-name"
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="mt-1 block min-h-10 w-full rounded-md border border-slate-700 bg-[#080E1A] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="edit-location" className="block text-xs font-medium text-slate-300">
                  Campus location
                </label>
                <input
                  id="edit-location"
                  type="text"
                  required
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="mt-1 block min-h-10 w-full rounded-md border border-slate-700 bg-[#080E1A] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="edit-desc" className="block text-xs font-medium text-slate-300">
                  Public description
                </label>
                <textarea
                  id="edit-desc"
                  rows={3}
                  required
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-slate-700 bg-[#080E1A] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="edit-private" className="block text-xs font-medium text-slate-300">
                  Private identifying details
                </label>
                <textarea
                  id="edit-private"
                  rows={2}
                  value={editPrivate}
                  onChange={(e) => setEditPrivate(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-slate-700 bg-[#080E1A] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              {editing.status !== 'recovered' && (
                <div>
                  <label htmlFor="edit-status" className="block text-xs font-medium text-slate-300">
                    Listing status (final recovery requires administrator approval)
                  </label>
                  <select
                    id="edit-status"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as 'open' | 'closed')}
                    className="mt-1 block min-h-10 w-full rounded-md border border-slate-700 bg-[#080E1A] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="open">Open for matching</option>
                    <option value="closed">Closed / withdrawn</option>
                  </select>
                </div>
              )}
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="min-h-10 rounded-md border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-[#16233B]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="min-h-10 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete report permanently?"
        description={
          deleting
            ? `This will withdraw "${deleting.itemName}" and remove any linked unverified matches.`
            : ''
        }
        confirmLabel="Delete Report"
        destructive
        busy={busyDelete}
        onCancel={() => setDeleting(null)}
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}
