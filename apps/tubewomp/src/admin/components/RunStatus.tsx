import { useState } from 'react';
import type { BlockProgress, ItemProgress, RunProgress, RunStatus } from '../../core/run.ts';
import { api } from '../api.ts';

const BADGES: Record<RunStatus | BlockProgress['status'], string> = {
  queued: 'badge-ghost',
  waiting: 'badge-ghost',
  running: 'badge-info',
  succeeded: 'badge-success',
  unchanged: 'badge-success badge-outline',
  reused: 'badge-outline',
  failed: 'badge-error',
  stopped: 'badge-warning',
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

/** How far a map block has got: a bar, with the count under it. */
export function ItemsBar({ items }: { items: ItemProgress }) {
  return (
    <div className="flex flex-col gap-1">
      <progress className="progress progress-info w-full" value={items.done} max={items.total} />
      <span className="text-label">{itemsText(items)}</span>
    </div>
  );
}

function itemsText({ done, total, dropped }: ItemProgress): string {
  const count = `${done.toLocaleString()} of ${total.toLocaleString()}`;
  return dropped === 0 ? count : `${count}, ${dropped.toLocaleString()} dropped`;
}

export function StopButton({ pipeId }: { pipeId: string }) {
  const [stopping, setStopping] = useState(false);

  function stop() {
    setStopping(true);
    // The button goes away when the run ends. If asking failed, let the person ask again.
    api.stopRun(pipeId).catch(() => setStopping(false));
  }

  return (
    <button
      type="button"
      className="btn btn-sm btn-outline btn-error"
      disabled={stopping}
      onClick={stop}
    >
      {stopping ? 'Stopping…' : 'Stop'}
    </button>
  );
}

/** One line on a run under way: what it is doing and for how long. */
export function RunProgressText({ progress }: { progress: RunProgress }) {
  const running = Object.entries(progress.blocks).find(([, block]) => block.status === 'running');
  const [id, block] = running ?? [];
  const items = block !== undefined && 'items' in block ? block.items : undefined;
  return (
    <span className="flex items-center gap-2 text-small" role="status">
      <span className="loading loading-spinner loading-xs" aria-hidden="true" />
      <span>
        {id === undefined ? 'Running' : `Running ${id}`}
        {items && `: ${itemsText(items)}`} · {clock(progress.elapsedSeconds)} of{' '}
        {clock(progress.limitSeconds)} at most
      </span>
    </span>
  );
}

function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
