import type { ItemStatus, RecoveryStatus, ReportType, VerificationStatus } from '../../shared/types.ts';

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatFullDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function toLocalDatetimeInput(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function getReportTypeMeta(type: ReportType): { label: string; className: string } {
  return type === 'lost'
    ? { label: 'Lost', className: 'text-rose-400 font-medium' }
    : { label: 'Found', className: 'text-sky-400 font-medium' };
}

export function getItemStatusMeta(status: ItemStatus): { label: string; className: string } {
  switch (status) {
    case 'open':
      return { label: 'Open', className: 'text-slate-300' };
    case 'matched':
      return { label: 'Potential match', className: 'text-amber-400' };
    case 'recovered':
      return { label: 'Recovered', className: 'text-emerald-400' };
    case 'closed':
      return { label: 'Closed', className: 'text-slate-400' };
  }
}

export function getVerificationStatusMeta(status: VerificationStatus): { label: string; className: string } {
  switch (status) {
    case 'unverified':
      return { label: 'Awaiting claim', className: 'text-amber-400' };
    case 'pending_review':
      return { label: 'Pending desk review', className: 'text-sky-400' };
    case 'approved':
      return { label: 'Approved', className: 'text-emerald-400' };
    case 'rejected':
      return { label: 'More proof needed', className: 'text-rose-400' };
    case 'dismissed':
      return { label: 'Dismissed', className: 'text-slate-400' };
  }
}

export function getRecoveryStatusMeta(status: RecoveryStatus): { label: string; className: string } {
  switch (status) {
    case 'approved_for_pickup':
      return { label: 'Ready for pickup', className: 'text-sky-400' };
    case 'recovered':
      return { label: 'Recovered', className: 'text-emerald-400' };
    case 'rejected':
      return { label: 'Rejected', className: 'text-rose-400' };
  }
}
