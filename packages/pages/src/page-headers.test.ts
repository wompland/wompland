import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';

import { HOMEPAGE_CSP, pageCsp, setPageHeaders, type Csp } from './page-headers.ts';

async function headersWith(csp: Csp): Promise<Headers> {
  const app = new Hono().get('/', (c) => {
    setPageHeaders(c, csp);
    return c.text('');
  });
  return (await app.request('/')).headers;
}

describe('pageCsp', () => {
  it('lets forms go on to the sign-in service', () => {
    assert.equal(
      pageCsp('https://auth.example/realm')['form-action'],
      "'self' https://auth.example",
    );
  });

  it('keeps forms on the womp when sign-in is off', () => {
    assert.equal(pageCsp(undefined)['form-action'], "'self'");
  });
});

describe('setPageHeaders', () => {
  it('sends each directive with its sources', async () => {
    const headers = await headersWith({ 'default-src': "'none'", 'img-src': "'self' https:" });
    assert.equal(
      headers.get('content-security-policy'),
      "default-src 'none'; img-src 'self' https:",
    );
  });

  it('allows no scripts, forms or frames on the homepage', async () => {
    const policy = (await headersWith(HOMEPAGE_CSP)).get('content-security-policy')!.split('; ');
    assert.ok(policy.includes("default-src 'none'"));
    assert.ok(policy.includes("form-action 'none'"));
    assert.ok(policy.includes("frame-ancestors 'none'"));
    assert.ok(!policy.some((directive) => directive.startsWith('script-src')));
  });

  it('keeps pages out of shared caches', async () => {
    assert.equal((await headersWith(HOMEPAGE_CSP)).get('cache-control'), 'private, no-cache');
  });
});
