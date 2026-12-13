import { createHmac, timingSafeEqual } from 'node:crypto';

const ALGORITHMS = new Set(['sha1', 'sha256', 'sha384', 'sha512']);

/** Checks a WebSub `X-Hub-Signature: <method>=<hex>` header against the pushed body. */
export function isValidSignature(
  header: string | undefined,
  body: Uint8Array,
  secret: string,
): boolean {
  const [method = '', hex = ''] = (header ?? '').trim().split('=', 2);
  if (!secret || !ALGORITHMS.has(method)) return false;
  const expected = createHmac(method, secret).update(body).digest();
  const given = Buffer.from(hex, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
