import { createHash } from 'node:crypto';
import { z } from 'zod';

import type { Store } from './db/store.ts';
import type { OwnerId } from './owner.ts';
import { checkPin, cut, oneLine, PIN_LIMITS, type Pin } from './pin.ts';

/** One bookmark in an export of Pinboard, whose names for things are its own. */
export interface PinboardEntry {
  href: string;
  /** The title. */
  description: string;
  /** The description. */
  extended: string;
  meta: string;
  hash: string;
  time: string;
  shared: 'yes' | 'no';
  toread: 'yes' | 'no';
  /** Spaces separate them. */
  tags: string;
}

/** The file is no export of Pinboard. The message says so to the person. */
export class NotPinboardError extends Error {}

export interface ImportOutcome {
  added: number;
  /** Pins that the person already had. */
  known: number;
  /** What could not be a pin: its address, or else its place in the file, and why. */
  refused: { name: string; reason: string }[];
}

const ENTRY = z.object({
  href: z.string(),
  description: z.string().nullish(),
  extended: z.string().nullish(),
  time: z.iso.datetime({ offset: true }),
  toread: z.string().nullish(),
  tags: z.string().nullish(),
});

export function readPinboard(text: string): unknown[] {
  let entries: unknown;
  try {
    entries = JSON.parse(text);
  } catch {
    throw new NotPinboardError('This file is not JSON. Choose the JSON file that Pinboard made.');
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new NotPinboardError('This file has no list of bookmarks in it.');
  }
  return entries;
}

/**
 * Adds what the person does not have yet. A pin that they have stays as it is, but for its date: it
 * gets the earlier one. What cannot be a pin does not keep the rest out.
 */
export function importPins(store: Store, owner: OwnerId, entries: unknown[]): ImportOutcome {
  const outcome: ImportOutcome = { added: 0, known: 0, refused: [] };
  store.transaction(() => {
    entries.forEach((entry, index) => importPin(store, owner, entry, index, outcome));
  });
  return outcome;
}

function importPin(
  { pins }: Store,
  owner: OwnerId,
  entry: unknown,
  index: number,
  outcome: ImportOutcome,
): void {
  const parsed = ENTRY.safeParse(entry);
  if (!parsed.success) {
    const reason = 'It has no address or no date.';
    outcome.refused.push({ name: `Bookmark ${index + 1}`, reason });
    return;
  }
  const { href, description, extended, time, toread, tags } = parsed.data;
  const checked = checkPin({
    url: href,
    title: cut(oneLine(description ?? '') || href, PIN_LIMITS.title),
    description: cut(extended?.trim() ?? '', PIN_LIMITS.description),
    tags: (tags ?? '').split(/[\s,]+/).map((tag) => cut(tag, PIN_LIMITS.tag)),
    readLater: toread === 'yes',
    isPrivate: false,
  });
  if (checked.kind === 'invalid') {
    const reason = Object.values(checked.errors).join(' ');
    outcome.refused.push({ name: cut(href, 200), reason });
    return;
  }
  const createdAt = new Date(time);
  const existing = pins.findByUrl(owner, checked.draft.url);
  if (existing === undefined) {
    pins.create(owner, checked.draft, createdAt);
    outcome.added += 1;
    return;
  }
  if (createdAt < new Date(existing.createdAt)) pins.backdate(existing, createdAt);
  outcome.known += 1;
}

export function pinboardEntry(pin: Pin): PinboardEntry {
  const tags = pin.tags.join(' ');
  const toread = pin.readLater ? 'yes' : 'no';
  return {
    href: pin.url,
    description: pin.title,
    extended: pin.description,
    meta: md5([pin.url, pin.title, pin.description, tags, toread].join('\n')),
    hash: md5(pin.url),
    time: pin.createdAt.replace(/\.\d+Z$/, 'Z'),
    // Nobody but the person sees a pin, and Pinboard would publish one that is shared.
    shared: 'no',
    toread,
    tags,
  };
}

/** What Pinboard identifies an address and a bookmark by. It protects nothing. */
const md5 = (text: string) => createHash('md5').update(text).digest('hex');
