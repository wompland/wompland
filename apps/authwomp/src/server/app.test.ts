import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import manifest from '../../package.json' with { type: 'json' };
import { createTestApp, ISSUER, signIn } from './testing.ts';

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

describe('request bodies', () => {
  const post = async (path: string, bytes: number) => {
    const { app } = await createTestApp();
    const body = new URLSearchParams({ email: 'a'.repeat(bytes) });
    return app.request(path, { method: 'POST', headers: { origin: ISSUER }, body });
  };

  it('refuses one that is too long, whoever sends it', async () => {
    for (const path of ['/login/email', '/token', '/end-session', '/admin/groups']) {
      const response = await post(path, 1024 * 1024);
      assert.equal(response.status, 413, path);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
    }
  });

  it('reads one that is only long', async () => {
    assert.equal((await post('/token', 1000 * 1000)).status, 400);
  });
});

describe('built assets', () => {
  it('links the stylesheet and scripts under a URL for this release', async () => {
    const t = await createTestApp();
    const page = await (await t.app.request('/login')).text();
    assert.ok(page.includes(`href="/assets/styles.css?v=${manifest.version}"`), 'stylesheet');
    assert.ok(page.includes(`src="/assets/passkeys.js?v=${manifest.version}"`), 'script');
  });
});
