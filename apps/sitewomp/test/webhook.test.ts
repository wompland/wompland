import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { APP_URL, BLOG, git, Lab, Laptop, siteName, until } from './lab.ts';

const NOTES = siteName('notes');
let lab: Lab;
let laptop: Laptop;

beforeEach(async () => {
  lab = await Lab.start();
  laptop = new Laptop(join(lab.root, 'ada'));
  await lab.add(laptop);
});
afterEach(() => lab.stop());

interface Webhook {
  address: string;
  secret: string;
}

const hosting = async (name = BLOG) => (await lab.open(`/sites/${name}/hosting`)).text();

/** What the page tells the person to give to GitHub. */
async function webhookOf(name = BLOG): Promise<Webhook> {
  const page = await hosting(name);
  const [address = ''] = new RegExp(`${APP_URL}/webhooks/[^<\\s]+`).exec(page) ?? [];
  const [secret = ''] = /\b[0-9a-f]{64}\b/.exec(page) ?? [];
  return { address, secret };
}

async function makeWebhook(name = BLOG): Promise<Webhook> {
  await lab.submit(`/sites/${name}/webhook`);
  const webhook = await webhookOf(name);
  assert.ok(webhook.secret);
  return webhook;
}

const signatureOf = (body: string, secret: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

interface Delivery {
  event?: string;
  body?: string;
  signature?: string | undefined;
  type?: string;
}

/** Sends what GitHub sends. */
function deliver({ address, secret }: Webhook, delivery: Delivery = {}): Promise<Response> {
  const { event = 'push', body = pushOf(newest()), type = 'application/json' } = delivery;
  const signature = 'signature' in delivery ? delivery.signature : signatureOf(body, secret);
  return lab.visit(address, {
    method: 'POST',
    headers: {
      'content-type': type,
      'x-github-event': event,
      ...(signature !== undefined && { 'x-hub-signature-256': signature }),
    },
    body,
  });
}

const newest = () => git(laptop.remote, 'rev-parse', 'trunk').trim();
const pushOf = (after: string, branch = 'trunk') =>
  JSON.stringify({
    ref: `refs/heads/${branch}`,
    after,
    repository: { full_name: 'ada/blog', default_branch: 'trunk' },
    commits: [{ id: after, message: 'Größer 🎉' }],
  });

const answerOf = async (response: Response) => [response.status, await response.text()];
const showsPage = (text: string) =>
  until(
    `${text} is live and the work is done`,
    async () => (await lab.page()) === text && !lab.publisher.isBusy(lab.site()),
  );
const releases = () => readdirSync(lab.folders.releases(BLOG)).length;
/** Pushes from the laptop and waits until that is live, so that all deliveries before it are done. */
const pushAndDeliver = async (webhook: Webhook, text: string) => {
  laptop.push({ 'page.txt': text });
  assert.equal((await deliver(webhook)).status, 202);
  await showsPage(text);
};

describe('a push to GitHub', () => {
  it('goes live by itself, and one that was sent twice does so once', async () => {
    const webhook = await makeWebhook();
    laptop.push({ 'page.txt': 'from the laptop' });
    const response = await deliver(webhook);
    assert.equal(response.status, 202);
    await showsPage('from the laptop');
    assert.equal(releases(), 2);
    assert.equal((await deliver(webhook)).status, 202);
    await pushAndDeliver(webhook, 'the next one');
    assert.equal(releases(), 3);
  });

  it('is answered before the site is built', async () => {
    const webhook = await makeWebhook();
    const build =
      'until [ -e go ]; do sleep 0.05; done; mkdir -p _site; cp page.txt _site/index.html';
    laptop.push({
      'page.txt': 'slow',
      'wompland.json': JSON.stringify({ build, output: '_site' }),
    });
    assert.equal((await deliver(webhook)).status, 202);
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    lab.write({ go: '' });
    await showsPage('slow');
  });

  it('changes nothing when it is to another branch, or when it is another event', async () => {
    const webhook = await makeWebhook();
    laptop.push({ 'page.txt': 'not yet' });
    for (const delivery of [
      { body: pushOf(newest(), 'draft') },
      { body: pushOf(newest(), 'draft/trunk') },
      { body: JSON.stringify({ ref: 'refs/tags/trunk', repository: {} }), event: 'create' },
      { event: 'issues' },
    ]) {
      assert.equal((await deliver(webhook, delivery)).status, 200);
      assert.equal(lab.publisher.isBusy(lab.site()), false);
    }
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
  });

  it('of SiteWomp itself does not build the site again', async () => {
    const webhook = await makeWebhook();
    lab.write({ 'page.txt': 'saved here' });
    await lab.build();
    await until('the save is pushed', () => laptop.log('%s')[0] === 'Update page.txt');
    assert.equal((await deliver(webhook)).status, 202);
    laptop.pull();
    await pushAndDeliver(webhook, 'from the laptop');
    assert.equal(releases(), 3);
  });

  it('is not lost when it arrives during an update, and many make few builds', async () => {
    const webhook = await makeWebhook();
    const { promise: held, resolve: goOn } = Promise.withResolvers<void>();
    const holding = lab.publisher.withWorkspace(lab.site(), () => held);
    laptop.push({ 'page.txt': 'push 0' });
    await deliver(webhook);
    const fetched = () =>
      git(lab.folders.git(BLOG), 'for-each-ref', '--format=%(objectname)', 'refs/remotes');
    await until('the update has looked', () => fetched().trim() === newest());
    for (let push = 1; push <= 10; push++) {
      laptop.push({ 'page.txt': `push ${push}` });
      await deliver(webhook);
    }
    goOn();
    await holding;
    await showsPage('push 10');
    assert.ok(releases() <= 3);
  });

  it('goes live after a restart, when nobody could hear of it', async () => {
    await makeWebhook();
    await lab.restart(() => laptop.push({ 'page.txt': 'during the deploy' }));
    await showsPage('during the deploy');
  });

  it('shows a conflict where an update does, and leaves the live site alone', async () => {
    const webhook = await makeWebhook();
    lab.write({ 'page.txt': 'ours\n' });
    laptop.push({ 'page.txt': 'theirs\n' });
    await deliver(webhook);
    await until('the conflict shows', () => lab.site().syncProblem !== undefined);
    assert.match(await hosting(), /changed the same lines, in page\.txt/);
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    assert.equal(lab.read('page.txt'), 'ours\n');
  });

  it('that does not build shows why, and leaves the live site alone', async () => {
    const webhook = await makeWebhook();
    laptop.push({ 'package.json': '{"scripts":{"build":"echo the reason; exit 3"}}' });
    await deliver(webhook);
    await until('the failure shows', () => lab.site().failure !== undefined);
    assert.match(await hosting(), /The build failed[\s\S]*the reason/);
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
  });
});

describe('a delivery', () => {
  it('is refused in the same way without the secret, whatever is there', async () => {
    const webhook = await makeWebhook();
    const other = new Laptop(join(lab.root, 'other'));
    await lab.add(other, NOTES);
    const unused = webhook.address.replace(/blog$/, NOTES);
    const nowhere = webhook.address.replace(/blog$/, 'nothing');
    const body = pushOf(newest());
    const good = signatureOf(body, webhook.secret);
    const refusals = [
      await deliver(webhook, { signature: undefined }),
      await deliver(webhook, { signature: '' }),
      await deliver(webhook, { signature: 'sha256=' }),
      await deliver(webhook, { signature: signatureOf(body, 'guess') }),
      await deliver(webhook, { signature: signatureOf(body, '') }),
      await deliver(webhook, { signature: good.replace('sha256=', 'sha1=') }),
      await deliver(webhook, { signature: `${good}0` }),
      await deliver(webhook, { signature: good, body: `${body} ` }),
      await deliver(webhook, { event: 'ping', body: '{}', signature: good }),
      await deliver(webhook, { body: 'no JSON', signature: good }),
      await deliver({ ...webhook, address: unused }),
      await deliver({ ...webhook, address: nowhere }),
      await deliver({ address: nowhere, secret: '' }),
    ];
    const secretOfNotes = (await makeWebhook(NOTES)).secret;
    assert.notEqual(secretOfNotes, webhook.secret);
    refusals.push(await deliver({ ...webhook, secret: secretOfNotes }));
    const answers = await Promise.all(refusals.map(answerOf));
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
    assert.equal(answers[0]?.[0], 401);
    for (const { headers } of refusals) assert.deepEqual([...headers], [...refusals[0]!.headers]);
    assert.equal(lab.publisher.isBusy(lab.site()), false);
  });

  it('is refused when it is too long, also when it does not say so', async () => {
    const webhook = await makeWebhook();
    const body = JSON.stringify({ filler: 'x'.repeat(5 * 1024 * 1024) });
    assert.equal((await deliver(webhook, { body })).status, 413);
    const inParts = new ReadableStream({
      pull: (controller) => controller.enqueue(new Uint8Array(1024 * 1024)),
    });
    const init = { method: 'POST', body: inParts, duplex: 'half' as const };
    assert.equal((await lab.visit(webhook.address, init)).status, 413);
  });

  it('waits for another time while too many others are on their way', async () => {
    const webhook = await makeWebhook();
    const { promise: held, resolve: end } = Promise.withResolvers<void>();
    const slow = Array.from({ length: 10 }, () => {
      const body = new ReadableStream({
        start: async (controller) => {
          await held;
          controller.close();
        },
      });
      return lab.visit(webhook.address, { method: 'POST', body, duplex: 'half' });
    });
    assert.equal((await deliver(webhook)).status, 503);
    end();
    for (const { status } of await Promise.all(slow)) assert.equal(status, 401);
    assert.equal((await deliver(webhook)).status, 202);
  });

  it('can be the push of thousands of files', async () => {
    const webhook = await makeWebhook();
    laptop.push({ 'page.txt': 'large' });
    const added = Array.from(
      { length: 40_000 },
      (_, file) => `content/uploads/2026/12/${file}.jpg`,
    );
    const body = JSON.stringify({ ...(JSON.parse(pushOf(newest())) as object), added });
    assert.equal((await deliver(webhook, { body })).status, 202);
    await showsPage('large');
  });

  it('that says hello is answered, and the page then says that it works', async () => {
    const webhook = await makeWebhook();
    assert.match(await hosting(), /GitHub has not called yet/);
    const hello = { event: 'ping', body: '{"zen":"Keep it simple"}' };
    await deliver(webhook, { ...hello, signature: 'sha256=wrong' });
    assert.match(await hosting(), /GitHub has not called yet/);
    assert.equal((await deliver(webhook, hello)).status, 200);
    assert.match(await hosting(), /GitHub last called on/);
  });

  it('says what to repair when its form is not the right one', async () => {
    const webhook = await makeWebhook();
    const form = { type: 'application/x-www-form-urlencoded', body: 'payload=%7B%7D' };
    const response = await deliver(webhook, { ...form, event: 'ping' });
    assert.equal(response.status, 415);
    assert.match(await response.text(), /application\/json/);
    for (const body of ['', '{', '[]', '{}', pushOf('--upload-pack=x')]) {
      assert.equal((await deliver(webhook, { body })).status, 400, body);
    }
  });
});

describe('the webhook of a site', () => {
  it('is shown to its owner with what GitHub asks for', async () => {
    assert.deepEqual(await webhookOf(), { address: '', secret: '' });
    const { address, secret } = await makeWebhook();
    assert.equal(address, `${APP_URL}/webhooks/github/blog`);
    assert.equal(secret.length, 64);
    assert.match(await hosting(), /application\/json/);
    assert.deepEqual(await webhookOf(), { address, secret });
  });

  it('gets another secret, and the one before works no more', async () => {
    const before = await makeWebhook();
    const after = await makeWebhook();
    assert.notEqual(after.secret, before.secret);
    assert.equal((await deliver(before)).status, 401);
    assert.equal((await deliver(after)).status, 202);
  });

  it('can be removed, also with its site', async () => {
    const webhook = await makeWebhook();
    await lab.submit('/sites/blog/remove-webhook');
    assert.deepEqual(await webhookOf(), { address: '', secret: '' });
    assert.equal((await deliver(webhook)).status, 401);
    const again = await makeWebhook();
    lab.sites.remove(BLOG);
    assert.equal((await deliver(again)).status, 401);
  });

  it('is nobody else’s to see or to change', async () => {
    const webhook = await makeWebhook();
    for (const action of ['webhook', 'remove-webhook']) {
      const path = `/sites/blog/${action}`;
      assert.equal((await lab.submit(path, {}, { person: 'eve' })).status, 404);
      const origin = 'https://blog.sites.example';
      assert.equal((await lab.submit(path, {}, { origin })).status, 403);
    }
    assert.deepEqual(await webhookOf(), webhook);
  });

  it('keeps its secret from agents, from the log and from other pages', async (t) => {
    const lines: unknown[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      t.mock.method(console, method, (...args: unknown[]) => lines.push(...args));
    }
    const webhook = await makeWebhook();
    await deliver(webhook);
    await deliver(webhook, { signature: 'sha256=wrong' });
    await deliver(webhook, { body: '{' });
    const agent = await lab.agent();
    const heard = [
      ...(await agent.use('list_sites')),
      ...(await agent.use('build_status', { site: BLOG })),
      ...(await agent.use('list_releases', { site: BLOG })),
      ...(await agent.use('update_site', { site: BLOG })),
      ...(await agent.use('build_site', { site: BLOG })),
      await (await lab.open('/')).text(),
      await (await lab.open('/sites/blog/status')).text(),
    ];
    assert.ok(!heard.join().includes(webhook.secret));
    assert.ok(!lines.map(String).join().includes(webhook.secret));
  });
});
