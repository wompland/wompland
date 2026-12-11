import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTestApp, signIn } from './testing.ts';

describe('security headers', () => {
  it('forbids framing, sniffing and cross-site referrers on every page', async () => {
    const t = await createTestApp();
    const admin = signIn(t, { isAdmin: true });
    const pages: [string, string?][] = [
      ['/login'],
      ['/account', admin.cookie],
      ['/admin', admin.cookie],
    ];
    for (const [path, cookie] of pages) {
      const response = await t.app.request(path, { headers: cookie ? { cookie } : {} });
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('x-frame-options'), 'DENY', path);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
      assert.equal(response.headers.get('referrer-policy'), 'same-origin', path);
      assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    }
  });

  it('lets pages load only their own scripts, styles and fonts', async () => {
    const t = await createTestApp();
    const csp = (await t.app.request('/login')).headers.get('content-security-policy') ?? '';
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.match(csp, /style-src 'self'(;|$)/);
    assert.match(csp, /font-src 'self' data:(;|$)/);
    // Profile pictures come from GitHub and Gravatar.
    assert.match(csp, /img-src 'self' https: data:(;|$)/);
  });
});
