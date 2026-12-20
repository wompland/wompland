import { createHash } from 'node:crypto';
import type { Block, BlockId, PipeDraft } from './pipe.ts';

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
  return fingerprintOf({ blocks: pipe.blocks.map(withoutPosition), edges: pipe.edges });
}

/**
 * Fingerprints what decides each block's result, apart from the blocks before
 * it: the block itself and what feeds each of its inputs.
 */
export function blockDefinitions(pipe: PipeDraft): Record<BlockId, Fingerprint> {
  return Object.fromEntries(
    pipe.blocks.map((block) => {
      const incoming = pipe.edges.filter((edge) => edge.to.block === block.id);
      const inputs = Object.fromEntries(incoming.map(({ from, to }) => [to.port, from]));
      return [block.id, fingerprintOf({ block: withoutPosition(block), inputs })];
    }),
  );
}

function withoutPosition({ position: _position, ...block }: Block) {
  return block;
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
