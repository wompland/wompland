import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const LENGTH = 22;

/** Differs between files with other content. Reads in parts, because a file can be larger than the memory. */
export async function hashOfFile(location: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(location), hash);
  return hash.digest('base64url').slice(0, LENGTH);
}

/** The same as `hashOfFile` gives for a file with this content. */
export const hashOf = (content: string | Uint8Array) =>
  createHash('sha256').update(content).digest('base64url').slice(0, LENGTH);
