import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { clientAddressResolver } from './client-address.ts';

/** The address the app sees for a request from `remoteAddress` with these headers. */
async function addressSeen(
  trustProxy: boolean,
  headers: Record<string, string> = {},
): Promise<string> {
  const app = new Hono().get('/', (c) => c.text(clientAddressResolver(trustProxy)(c)));
  const env = { incoming: { socket: { remoteAddress: '10.0.0.1' } } };
  return (await app.request('/', { headers }, env)).text();
}

describe('clientAddressResolver', () => {
  it('uses the connection address and ignores X-Forwarded-For by default', async () => {
    assert.equal(await addressSeen(false, { 'x-forwarded-for': '203.0.113.9' }), '10.0.0.1');
  });

  it('behind a trusted proxy, uses the entry the proxy added, not ones the client sent', async () => {
    const headers = { 'x-forwarded-for': '198.51.100.7, 203.0.113.9' };
    assert.equal(await addressSeen(true, headers), '203.0.113.9');
  });

  it('falls back to the connection address when the proxy sent no header', async () => {
    assert.equal(await addressSeen(true), '10.0.0.1');
  });
});
