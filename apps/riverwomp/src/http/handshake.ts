import type { IncomingMessage } from 'node:http';

/** 16 random bytes in base64: 22 characters and two of padding. */
const KEY = /^[+/0-9A-Za-z]{22}==$/;
const UPGRADE_TOKEN = /(?:^|,)[ \t]*upgrade[ \t]*(?:,|$)/i;

type Headers = IncomingMessage['headers'];

/** Node hands a request to the upgrade path only when `Connection` names the upgrade. */
function asksToUpgrade({ upgrade, connection }: Headers): boolean {
  return upgrade?.toLowerCase() === 'websocket' && UPGRADE_TOKEN.test(connection ?? '');
}

/** River speaks no subprotocol, so a client that offers one is not one of ours. */
function isPlainVersion13(headers: Headers): boolean {
  return (
    headers['sec-websocket-version'] === '13' && headers['sec-websocket-protocol'] === undefined
  );
}

/**
 * True for a request `ws` is certain to upgrade. One that `ws` would abort is turned
 * away before the upgrade starts, so every refusal is the same empty 400.
 *
 * Judges the Node request, which is what `ws` reads. Hono's copy of the headers drops
 * empty values, and its replay of an upgrade is always a GET.
 */
export function isWebSocketHandshake(request: IncomingMessage | undefined): boolean {
  if (request?.method !== 'GET') return false;
  const { headers } = request;
  return (
    asksToUpgrade(headers) &&
    isPlainVersion13(headers) &&
    KEY.test(headers['sec-websocket-key'] ?? '')
  );
}
