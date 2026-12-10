import { createHash } from 'node:crypto';
import type { PipeDraft } from './pipe.ts';

/** A stable hash of a JSON value: equal values give equal fingerprints whatever their key order. */
export type Fingerprint = string;

export function fingerprintOf(value: unknown): Fingerprint {
  return createHash('sha256').update(canonicalJson(value)).digest('base64url');
}

/**
 * Fingerprints what decides a run's results: the blocks and edges. Moving a
 * block on the canvas, renaming the pipe or changing its triggers does not
 * change it.
 */
export function pipeFingerprint(pipe: PipeDraft): Fingerprint {
  const blocks = pipe.blocks.map(({ position: _position, ...block }) => block);
  return fingerprintOf({ blocks, edges: pipe.edges });
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}
