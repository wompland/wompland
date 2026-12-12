import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { TestApp } from './testing.ts';
import { createTestApp, FakeMailer, formHeaders, signIn } from './testing.ts';

const MINUTE = 60_000;

let t: TestApp;
let mailer: FakeMailer;

beforeEach(async () => {
  mailer = new FakeMailer();
  t = await createTestApp({ mailer });
});

/** Asks for a sign-in link and checks the page looks the same whether or not it was sent. */
async function requestLink(email: string): Promise<void> {
  const response = await t.app.request('/login/email', {
    method: 'POST',
    headers: formHeaders(),
    body: new URLSearchParams({ email }),
  });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Check your email/);
}

describe('limits on email links', () => {
  it('sends one link per address a minute', async () => {
    await requestLink('ada@example.com');
    await requestLink('ada@example.com');
    assert.equal(mailer.sent.length, 1);
    t.clock.advance(MINUTE);
    await requestLink('ada@example.com');
    assert.equal(mailer.sent.length, 2);
  });

  it('sends five links per address an hour', async () => {
    for (let i = 0; i < 6; i += 1) {
      await requestLink('ada@example.com');
      t.clock.advance(MINUTE);
    }
    assert.equal(mailer.sent.length, 5);
    t.clock.advance(55 * MINUTE);
    await requestLink('ada@example.com');
    assert.equal(mailer.sent.length, 6);
  });

  it('sends twenty links per client address an hour', async () => {
    for (let i = 0; i < 21; i += 1) await requestLink(`person${i}@example.com`);
    assert.equal(mailer.sent.length, 20);
    t.client.ip = '192.0.2.2';
    await requestLink('person21@example.com');
    assert.equal(mailer.sent.length, 21);
  });

  it('counts email links by result', async () => {
    await requestLink('ada@example.com');
    await requestLink('ada@example.com');
    assert.equal(await t.counted('authwomp.email_links', { result: 'sent' }), 1);
    assert.equal(await t.counted('authwomp.email_links', { result: 'limited' }), 1);
  });

  it('logs a link that was not sent without the address it was for', async (test) => {
    const lines: string[] = [];
    test.mock.method(console, 'warn', (line: string) => lines.push(line));
    test.mock.method(console, 'error', (line: string) => lines.push(line));
    await requestLink('ada@example.com');
    await requestLink('ada@example.com');
    mailer.failing = true;
    await t.app.request('/login/email', {
      method: 'POST',
      headers: formHeaders(),
      body: new URLSearchParams({ email: 'bob@example.com' }),
    });
    assert.equal(lines.length, 2);
    assert.match(lines[0] ?? '', /not sent: over 1 per email/);
    assert.match(lines[1] ?? '', /not sent\n.*The mail server is down/);
    assert.doesNotMatch(lines.join('\n'), /example\.com|192\.0\.2/);
  });

  it('does not count a link that could not be sent', async () => {
    mailer.failing = true;
    const failed = await t.app.request('/login/email', {
      method: 'POST',
      headers: formHeaders(),
      body: new URLSearchParams({ email: 'ada@example.com' }),
    });
    assert.equal(failed.status, 502);
    assert.equal(await t.counted('authwomp.email_links', { result: 'failed' }), 1);
    mailer.failing = false;
    await requestLink('ada@example.com');
    assert.equal(mailer.sent.length, 1);
  });

  it('limits links that add an address from /account too', async () => {
    const bob = signIn(t, { name: 'Bob' });
    for (let i = 0; i < 2; i += 1) {
      const response = await t.app.request('/account/link/email', {
        method: 'POST',
        headers: formHeaders(bob.cookie),
        body: new URLSearchParams({ email: 'bob@example.com' }),
      });
      assert.equal(response.headers.get('location'), '/account?notice=email-sent');
    }
    assert.equal(mailer.sent.length, 1);
  });
});
