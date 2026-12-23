export interface IconImage {
  type: string;
  bytes: Uint8Array;
}

/**
 * What the bytes of each kind of icon begin with, in Latin-1. SVG is left out on
 * purpose: it can hold scripts, and hardly any site has only an SVG at `/favicon.ico`.
 */
const SIGNATURES: [type: string, matches: (head: string) => boolean][] = [
  ['image/png', (head) => head.startsWith('\x89PNG\r\n\x1a\n')],
  ['image/x-icon', (head) => head.startsWith('\0\0\x01\0')],
  ['image/gif', (head) => /^GIF8[79]a/.test(head)],
  ['image/jpeg', (head) => head.startsWith('\xff\xd8\xff')],
  ['image/webp', (head) => head.startsWith('RIFF') && head.endsWith('WEBP')],
];
const LONGEST_SIGNATURE = 12;

/** Judged by the bytes, since servers often send an icon, or an error page, under a wrong type. */
export function iconImage(bytes: Uint8Array): IconImage | undefined {
  const head = Buffer.from(bytes.subarray(0, LONGEST_SIGNATURE)).toString('latin1');
  const type = SIGNATURES.find(([, matches]) => matches(head))?.[0];
  return type === undefined ? undefined : { type, bytes };
}
