import type { FormatId, Value } from './formats/index.ts';
import type { Subscription } from '@wompland/domain';

/** A value in a few words, for the run log. */
export function describeValue(value: Value): string {
  if (value.list) return `${value.format} list of ${value.data.length.toLocaleString('en-US')}`;
  return describeItem(value.format, value.data);
}

function describeItem(format: FormatId, data: unknown): string {
  if (format === 'url') return data as string;
  if (format === 'subscription') {
    const { title, feedUrl } = data as Subscription;
    return `"${title}" ${feedUrl}`;
  }
  const { items, subscriptions } = data as { items?: unknown[]; subscriptions?: unknown[] };
  const entries = items ?? subscriptions;
  return entries === undefined
    ? `${format} document`
    : `${format} with ${entries.length.toLocaleString('en-US')} entries`;
}
