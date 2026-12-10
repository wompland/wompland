import type { BlockResult, RunStatus } from '../../core/run.ts';

const BADGES: Record<RunStatus | BlockResult['status'], string> = {
  queued: 'badge-ghost',
  running: 'badge-info',
  succeeded: 'badge-success',
  unchanged: 'badge-success badge-outline',
  failed: 'badge-error',
  skipped: 'badge-ghost',
  halted: 'badge-outline',
};

export function StatusBadge({ status }: { status: keyof typeof BADGES }) {
  return <span className={`badge badge-sm ${BADGES[status]}`}>{status}</span>;
}

export function formatTime(iso: string | undefined): string {
  return iso === undefined ? '—' : new Date(iso).toLocaleString();
}

export function duration(startedAt: string | undefined, finishedAt: string | undefined): string {
  if (startedAt === undefined || finishedAt === undefined) return '—';
  return `${((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000).toFixed(1)} s`;
}
