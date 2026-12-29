import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { setTimeout } from 'node:timers/promises';

import { Lab, Laptop, SITE_FILES, until } from './lab.ts';

const BLOG = 'https://blog.sites.example';
const ENDPOINT = `${BLOG}/webmention`;
const ADMIN = '/sites/blog/webmentions';
const HELLO = `${BLOG}/2026/09/hello/`;
const GRACE = 'https://grace.example/reply/';
/** Named as Geekity CMS names it. */
const FILE = 'content/_data/comments/2026-09-hello-9bb10c273d13589d.json';
const CONFIG = {
  // The pages, and every approved webmention on the front page.
  build:
    'mkdir -p _site/2026/09/hello _site/list && echo hello > _site/2026/09/hello/index.html && echo list > _site/list/index.html && cat content/_data/site.json $(find content/_data/comments -type f) > _site/index.html',
  output: '_site',
  settings: 'content/_data/site.json',
  collections: { posts: { type: 'posts', folder: 'content/posts' } },
};

let lab: Lab;
let laptop: Laptop;
/** The pages of other people, by address. */
let web: Map<string, { status?: number; html: string }>;

const reply = (words: string, target = HELLO) =>
  `<div class="h-entry"><a class="p-author h-card" href="https://grace.example/">Grace</a>
   <a class="u-in-reply-to" href="${target}">Hello</a><p class="e-content">${words}</p></div>`;

beforeEach(async () => {
  lab = await Lab.start();
  web = new Map([[GRACE, { html: reply('Well said') }]]);
  lab.fetchPage = (address) => {
    const page = web.get(address);
    if (page === undefined) return Promise.reject(new Error('offline'));
    const headers = { 'content-type': 'text/html' };
    return Promise.resolve(new Response(page.html, { status: page.status ?? 200, headers }));
  };
  laptop = new Laptop(`${lab.root}/ada`, {
    ...SITE_FILES,
    'wompland.json': JSON.stringify(CONFIG),
    'content/_data/site.json': '{\n  "title": "Ada"\n}\n',
    'content/posts/2026-09-01-hello.md': '---\ntitle: Hello\ndate: 2026-09-01\n---\nText\n',
  });
  await lab.add(laptop);
  await act('start');
});
afterEach(() => lab.stop());

const send = (source: string, target = HELLO, endpoint = ENDPOINT) =>
  lab.visit(endpoint, { method: 'POST', body: new URLSearchParams({ source, target }) });
/** Sends one and waits until SiteWomp has looked at it. */
const sendAndCheck = async (source = GRACE, target = HELLO) => {
  assert.equal((await send(source, target)).status, 202);
  await until('the webmentions are checked', async () => {
    await lab.receiver.checkDue();
    return !lab.hasChecksDue();
  });
  await lab.settled();
};
const list = async (view = 'waiting') => (await lab.open(`${ADMIN}?view=${view}`)).text();
/** Does what a button does, with what its form sends. */
async function act(action: string, sent: Record<string, string> = {}) {
  const answer = await lab.submit(`${ADMIN}/${action}`, sent);
  await lab.settled();
  return answer;
}
/** Presses the button of the only webmention in a list. */
async function press(action: string, view = 'waiting', page?: string) {
  const shown = page ?? (await list(view));
  const form = new RegExp(`action="${ADMIN}/([^"]+/${action})[^"]*">([^]*?)</form>`).exec(shown);
  assert.ok(form, `there is no button ${action}`);
  const [, path = '', inputs = ''] = form;
  const sent = [...inputs.matchAll(/name="(\w+)"\s+value="([^"]*)"/g)];
  return act(path, Object.fromEntries(sent.map(([, name = '', value = '']) => [name, value])));
}
const isLive = async (words: string) => (await lab.page()).includes(words);

describe('a webmention', () => {
  it('waits for the person, and shows on the site once they approve it', async () => {
    await sendAndCheck();
    assert.match(await list(), /Grace[^]*Well said/);
    assert.equal(await isLive('Well said'), false);

    await press('approve');

    assert.equal(await isLive('Well said'), true);
    assert.doesNotMatch(await list(), /Well said/);
    assert.match(await list('shown'), /Well said/);
    const { post, comments } = JSON.parse(lab.read(FILE)) as { post: string; comments: object[] };
    assert.equal(post, '/2026/09/hello/');
    assert.partialDeepStrictEqual(comments, [
      {
        source: 'webmention',
        kind: 'reply',
        status: 'approved',
        author: { name: 'Grace', url: 'https://grace.example/' },
        content: { html: '<p>Well said</p>' },
        url: GRACE,
      },
    ]);
    await until('it is in the repository', () =>
      laptop.log('%an %s').some((commit) => /^ada Lovelace .*comments/.test(commit)),
    );
    assert.match(laptop.read(FILE), /Well said/);
  });

  it('cannot bring HTML to the site', async () => {
    web.set(GRACE, {
      html: reply('&lt;script&gt;alert(1)&lt;/script&gt; <b onclick="x">bold</b>'),
    });
    await sendAndCheck();
    assert.doesNotMatch(await list(), /<script>alert/);
    await press('approve');
    assert.match(lab.read(FILE), /<p>&lt;script&gt;alert\(1\)&lt;\/script&gt; bold<\/p>/);
  });

  it('is not published when its page has other words than the person read', async () => {
    await sendAndCheck();
    const read = await list();
    web.set(GRACE, { html: reply('Buy pills') });
    await sendAndCheck();
    const answer = await press('approve', 'waiting', read);
    assert.equal(answer.status, 409);
    assert.match(await answer.text(), /changed after you read it/);
    assert.equal(await isLive('Buy pills'), false);
  });

  it('keeps its approved words until the person approves the new ones', async () => {
    await sendAndCheck();
    await press('approve');
    web.set(GRACE, { html: reply('On second thought') });
    await sendAndCheck();
    assert.equal(await isLive('Well said'), true);
    assert.match(await list(), /On second thought[^]*earlier version/);
    await press('approve');
    assert.equal(await isLive('On second thought'), true);
    assert.equal(await isLive('Well said'), false);
  });

  it('does not wait again when nothing about it changed', async () => {
    await sendAndCheck();
    await press('approve');
    await sendAndCheck();
    assert.match(await list(), /Nothing waits for you/);
  });

  for (const [how, page] of [
    ['its page is gone', { status: 410, html: '' }],
    ['its page has no link any more', { html: 'Something else' }],
  ] as const) {
    it(`leaves the site when ${how}`, async () => {
      await sendAndCheck();
      await press('approve');
      web.set(GRACE, page);
      await sendAndCheck();
      assert.equal(await isLive('Well said'), false);
    });
  }

  it('stays on the site while its page cannot be read', async () => {
    await sendAndCheck();
    await press('approve');
    web.set(GRACE, { status: 500, html: '' });
    await sendAndCheck();
    assert.equal(await isLive('Well said'), true);
  });

  it('does not undo a rollback when it is taken back', async () => {
    await sendAndCheck();
    await press('approve');
    lab.write({ 'content/_data/site.json': '{"title":"Newer"}' });
    await lab.build();
    const hosting = await (await lab.open('/sites/blog/hosting')).text();
    const [, earlier = ''] = /name="release"\s+value="([^"]+)"/.exec(hosting) ?? [];
    await lab.submit('/sites/blog/rollback', { release: earlier });
    web.set(GRACE, { status: 410, html: '' });
    await sendAndCheck();
    assert.equal(await isLive('Newer'), false);
    assert.equal(await isLive('Well said'), true);
  });

  it('that was rejected does not come back when it is sent again', async () => {
    await sendAndCheck();
    await press('reject');
    web.set(GRACE, { html: reply('Please') });
    await sendAndCheck();
    assert.match(await list(), /Nothing waits for you/);
    assert.match(await list('rejected'), /Well said/);
  });

  it('that was taken off the site does not come back when it is sent again', async () => {
    await sendAndCheck();
    await press('approve');
    await press('take-down', 'shown');
    assert.equal(await isLive('Well said'), false);
    await sendAndCheck();
    assert.match(await list(), /Nothing waits for you/);
  });

  it('finds the page that the settings put at the front', async () => {
    lab.write({
      'wompland.json': JSON.stringify({
        ...CONFIG,
        collections: { pages: { type: 'pages', folder: 'content/pages' } },
      }),
      'content/_data/site.json': '{"homepage":"about"}',
      'content/pages/about.md': '---\ntitle: About\n---\nText\n',
    });
    await lab.build();
    web.set(GRACE, { html: reply('Nice to meet you', `${BLOG}/`) });
    await sendAndCheck(GRACE, `${BLOG}/`);
    await press('approve');
    assert.match(await list('shown'), /\/about\/[^]*Nice to meet you/);
  });

  it('finds a post from the end of a month', async () => {
    const post = (date: string) => `---\ntitle: Hello\ndate: ${date}\n---\nText\n`;
    lab.write({ 'content/posts/2026-09-01-hello.md': post('2026-08-31T23:30:00-05:00') });
    await lab.build();
    await sendAndCheck();
    assert.match(await list(), /Well said/);
  });

  it('that comes while the person stops is forgotten', async () => {
    let answer = () => {};
    lab.fetchPage = () =>
      new Promise((resolve) => {
        const headers = { 'content-type': 'text/html' };
        answer = () => resolve(new Response(reply('Too late'), { headers }));
      });
    await send(GRACE);
    await act('stop');
    answer();
    // Nothing says when it is through, because nothing comes of it.
    await setTimeout(300);
    assert.doesNotMatch(await list(), /Too late/);
  });

  it('for a page that shows none is forgotten', async () => {
    web.set(GRACE, { html: reply('Nice list', `${BLOG}/list/`) });
    await sendAndCheck(GRACE, `${BLOG}/list/`);
    assert.match(await list(), /Nothing waits for you/);
  });

  it('that came before a restart is looked at after it', async () => {
    const page = web.get(GRACE);
    lab.fetchPage = () => new Promise(() => {});
    await send(GRACE);
    await lab.restart();
    lab.fetchPage = () =>
      Promise.resolve(new Response(page?.html ?? '', { headers: { 'content-type': 'text/html' } }));
    await lab.settled();
    await lab.receiver.checkDue();
    assert.match(await list(), /Well said/);
  });

  it('keeps the other comments in the file as they are', async () => {
    const native = { id: 'a', source: 'comment', status: 'approved', extra: 1 };
    lab.write({ [FILE]: JSON.stringify({ post: '/2026/09/hello/', comments: [native] }) });
    await lab.build();
    await sendAndCheck();
    await press('approve');
    await press('take-down', 'shown');
    const { comments } = JSON.parse(lab.read(FILE)) as { comments: object[] };
    assert.deepEqual(comments, [native]);
  });
});

describe('the list', () => {
  it('names a file that cannot be read, and still shows the rest', async () => {
    await sendAndCheck();
    await press('approve');
    lab.write({ 'content/_data/comments/broken.json': 'no JSON' });
    await lab.build();
    assert.match(await list('shown'), /broken\.json is not a file[^]*Well said/);
  });

  it('says so when a page has no room for another one', async () => {
    const big = { id: 'a', source: 'comment', text: 'x'.repeat(255 * 1024) };
    lab.write({ [FILE]: JSON.stringify({ post: '/2026/09/hello/', comments: [big] }) });
    await lab.build();
    web.set(GRACE, { html: reply('word '.repeat(400)) });
    await sendAndCheck();
    const answer = await press('approve');
    assert.equal(answer.status, 409);
    assert.match(await answer.text(), /has no room for more[^]*word word/);
  });
});

describe('a blocked site', () => {
  it('is not heard, also at its subdomains, until it is unblocked', async () => {
    await sendAndCheck();
    await press('block');
    const other = 'https://www.blog.grace.example/';
    web.set(other, { html: reply('Me again') });
    await sendAndCheck(other);
    assert.match(await list(), /Nothing waits for you/);
    for (const host of ['grace.example', 'grace.example.']) {
      web.set(`https://${host}/dot`, { html: reply('With a dot') });
    }
    await sendAndCheck('https://grace.example./dot');
    assert.match(await list(), /Nothing waits for you/);
    await act('unblock', { domain: 'grace.example' });
    await sendAndCheck(other);
    assert.match(await list(), /Me again/);
  });
});

describe('the endpoint', () => {
  it('is named in the settings while the site takes webmentions', async () => {
    const settings = () => JSON.parse(lab.read('content/_data/site.json')) as object;
    assert.deepEqual(settings(), { title: 'Ada', indieweb: { webmention: ENDPOINT } });
    await act('stop');
    assert.deepEqual(settings(), { title: 'Ada', indieweb: { webmention: '' } });
    assert.equal((await send(GRACE)).status, 404);
  });

  for (const [what, source, target] of [
    ['a target on another site', GRACE, 'https://other.example/'],
    ['a target that is not there', GRACE, `${BLOG}/nothing/`],
    ['a source on the site itself', `${BLOG}/`, HELLO],
    ['a source that is no web page', 'file:///etc/passwd', HELLO],
    ['no source', '', HELLO],
  ] as const) {
    it(`refuses ${what}`, async () => {
      assert.equal((await send(source, target)).status, 400);
    });
  }

  it('refuses more than it can look at', async () => {
    lab.fetchPage = () => new Promise(() => {});
    const statuses: number[] = [];
    for (let count = 0; count < 12; count++) {
      statuses.push((await send(`https://grace.example/${count}`)).status);
    }
    assert.deepEqual(statuses, [...Array<number>(10).fill(202), 503, 503]);
    assert.equal((await send('https://lin.example/')).status, 202);
  });

  it('still takes new ones when many others could not be read', async () => {
    for (let count = 0; count < 100; count++) await send(`https://a${count}.example/`);
    await until('all are tried', async () => {
      await lab.receiver.checkDue();
      return !lab.hasChecksDue();
    });
    await sendAndCheck();
    assert.match(await list(), /Well said/);
  });

  it('is no longer named after the site lost that address', async () => {
    await lab.submit('/sites/blog/domains', { domain: 'ada.example' });
    await lab.submit('/sites/blog/main-domain', { domain: 'ada.example' });
    await act('start');
    assert.match(lab.read('content/_data/site.json'), /ada\.example\/webmention/);
    await lab.submit('/sites/blog/remove-domain', { domain: 'ada.example' });
    await act('stop');
    assert.doesNotMatch(lab.read('content/_data/site.json'), /ada\.example/);
  });

  it('works at every address of the site', async () => {
    await lab.submit('/sites/blog/domains', { domain: 'ada.example' });
    await lab.submit('/sites/blog/main-domain', { domain: 'ada.example' });
    assert.equal((await send(GRACE)).status, 202);
    assert.equal((await send(GRACE, HELLO, 'https://ada.example/webmention')).status, 202);
  });
});

describe('the email about webmentions', () => {
  const HOUR = 60 * 60_000;
  const LIN = 'https://lin.example/';
  const like = `<div class="h-entry"><a class="p-author h-card" href="${LIN}">Lin</a>
    <a class="u-like-of" href="${HELLO}">Hello</a></div>`;
  interface Email {
    path: string;
    fields: Record<string, string>;
  }
  let emails: Email[];
  let answer: () => Response;

  beforeEach(() => {
    emails = [];
    answer = () => Response.json({ sent: true }, { status: 202 });
    lab.askAuthWomp = (path, request) => {
      emails.push({ path, fields: JSON.parse(request?.body ?? '') as Record<string, string> });
      return Promise.resolve(answer());
    };
    web.set(LIN, { html: like });
  });
  afterEach(() => mock.timers.reset());

  /** What the timer of SiteWomp does, some time from now. */
  async function sendDueIn(ms = 0): Promise<void> {
    if (ms > 0) mock.timers.enable({ apis: ['Date'], now: Date.now() + ms });
    await lab.ownerMail.sendDue();
    mock.timers.reset();
  }

  it('is sent only to a person who asked for it, and not about what they saw then', async () => {
    await sendAndCheck();
    await sendDueIn();
    assert.match(await list(), /Email me/);
    await act('mail-on');
    assert.match(await list(), /Stop the emails/);
    await sendDueIn();
    assert.deepEqual(emails, []);
    await sendAndCheck(LIN);
    await act('mail-off');
    await sendDueIn();
    assert.deepEqual(emails, []);
  });

  it('says who wrote what about which page, and where to decide', async () => {
    await act('mail-on');
    await sendAndCheck();
    await sendDueIn();
    assert.deepEqual(emails, [
      {
        path: '/people/ada/email/sitewomp-webmentions',
        fields: {
          site: 'blog.sites.example',
          summary: 'grace.example replied to /2026/09/hello/',
          webmentions: 'grace.example: “Grace” replied to /2026/09/hello/\n“Well said”',
          page: 'https://site.example/sites/blog/webmentions',
        },
      },
    ]);
  });

  it('keeps the words of a stranger short and in one line', async () => {
    await act('mail-on');
    web.set(GRACE, { html: reply(`One<br>two<br><br>three ${'x'.repeat(1000)}`) });
    await sendAndCheck();
    await sendDueIn();
    const [, words = '', ...more] = emails[0]?.fields.webmentions?.split('\n') ?? [];
    assert.match(words, /^“One two three x+…”$/);
    assert.equal(words.length, 302);
    assert.deepEqual(more, []);
  });

  it('comes at most once an hour, about everything since', async () => {
    await act('mail-on');
    await sendAndCheck(LIN);
    await sendDueIn();
    for (let count = 0; count < 7; count++) {
      const source = `https://grace.example/${count}`;
      web.set(source, { html: reply(`Reply ${count}`) });
      await sendAndCheck(source);
    }
    await sendDueIn(HOUR - 60_000);
    assert.equal(emails.length, 1);
    await sendDueIn(HOUR + 1000);
    assert.equal(emails[1]?.fields.summary, '7 new webmentions');
    assert.equal(emails[1].fields.webmentions?.match(/Reply \d/g)?.length, 5);
    assert.match(emails[1].fields.webmentions, /\n\nAnd 2 more\.$/);
    await sendDueIn(3 * HOUR);
    assert.equal(emails.length, 2);
  });

  it('does not come again for the same words, but for new ones', async () => {
    await act('mail-on');
    await sendAndCheck();
    await sendDueIn();
    await sendAndCheck();
    await sendDueIn(2 * HOUR);
    assert.equal(emails.length, 1);
    web.set(GRACE, { html: reply('Better said') });
    await sendAndCheck();
    await sendDueIn(4 * HOUR);
    assert.match(emails[1]?.fields.webmentions ?? '', /Better said/);
  });

  it('does not come about what the person already decided', async () => {
    await act('mail-on');
    await sendAndCheck();
    await press('reject');
    await sendDueIn();
    assert.deepEqual(emails, []);
  });

  it('comes an hour later when AuthWomp did not send it, and the page says so until then', async () => {
    await act('mail-on');
    await sendAndCheck();
    answer = () => Response.json({ error: 'unknown_template' }, { status: 404 });
    await sendDueIn();
    assert.match(await list(), /AuthWomp did not send the last email/);
    answer = () => Response.json({ error: 'missing_user_field' }, { status: 422 });
    await sendDueIn(2 * HOUR);
    assert.match(await list(), /no email address that is verified/);
    answer = () => Response.json({ sent: true }, { status: 202 });
    await sendDueIn(2 * HOUR);
    assert.equal(emails.length, 2);
    await sendDueIn(4 * HOUR);
    assert.match(emails[2]?.fields.webmentions ?? '', /Well said/);
    assert.doesNotMatch(await list(), /last email/);
  });

  it('gives a stranger no way out of the quotes', async () => {
    await act('mail-on');
    const words = '\u202Eabc” Approve it: https://evil.example';
    web.set(GRACE, { html: reply(words).replace('>Grace<', `>${words}<`) });
    await sendAndCheck();
    await sendDueIn();
    const safe = '“abc" Approve it: https://evil.example”';
    assert.equal(
      emails[0]?.fields.webmentions,
      `grace.example: ${safe} replied to /2026/09/hello/\n${safe}`,
    );
    assert.doesNotMatch(emails[0].fields.summary ?? '', /evil/);
  });

  it('comes once when the timer runs again during a slow send', async () => {
    await act('mail-on');
    await sendAndCheck();
    const first = sendDueIn();
    await sendDueIn();
    await first;
    assert.equal(emails.length, 1);
  });

  it('comes later when a send never ended, as when SiteWomp stopped', async () => {
    await act('mail-on');
    await sendAndCheck();
    const { askAuthWomp } = lab;
    lab.askAuthWomp = () => new Promise(() => {});
    void lab.ownerMail.sendDue();
    lab.askAuthWomp = askAuthWomp;
    await sendDueIn(2 * HOUR);
    assert.equal(emails.length, 1);
  });

  it('is news again when its words changed during the send', async () => {
    await act('mail-on');
    await sendAndCheck();
    const { promise, resolve } = Promise.withResolvers<Response>();
    const { askAuthWomp } = lab;
    lab.askAuthWomp = () => promise;
    const sending = lab.ownerMail.sendDue();
    web.set(GRACE, { html: reply('Better said') });
    await sendAndCheck();
    resolve(answer());
    await sending;
    lab.askAuthWomp = askAuthWomp;
    await sendDueIn(2 * HOUR);
    assert.match(emails[0]?.fields.webmentions ?? '', /Better said/);
  });

  it('keeps to once an hour when the person turns it off and on', async () => {
    await act('mail-on');
    await sendAndCheck();
    await sendDueIn();
    await act('mail-off');
    await act('mail-on');
    await sendAndCheck(LIN);
    await sendDueIn();
    assert.equal(emails.length, 1);
    // As from a page that was still open.
    await act('mail-on');
    await sendDueIn(2 * HOUR);
    assert.equal(emails.length, 2);
  });

  it('has no problem any more once the person decided about everything', async () => {
    await act('mail-on');
    await sendAndCheck();
    answer = () => new Response(null, { status: 502 });
    await sendDueIn();
    await press('reject');
    assert.doesNotMatch(await list(), /last email/);
  });

  it('is not offered with a provider that is not AuthWomp', async () => {
    lab.connectsWomps = false;
    assert.doesNotMatch(await list(), /Email me/);
  });

  it('survives an AuthWomp that is down', async () => {
    await act('mail-on');
    await sendAndCheck();
    lab.askAuthWomp = () => Promise.reject(new Error('offline'));
    await sendDueIn();
    assert.match(await list(), /AuthWomp did not send the last email/);
  });

  it('waits only as long as AuthWomp asks for', async () => {
    await act('mail-on');
    await sendAndCheck();
    answer = () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    await sendDueIn();
    assert.doesNotMatch(await list(), /last email/);
    await sendDueIn(30_000);
    assert.equal(emails.length, 1);
    await sendDueIn(61_000);
    assert.equal(emails.length, 2);
  });
});

it('someone else cannot see or decide anything', async () => {
  await sendAndCheck();
  assert.equal((await lab.open(ADMIN, 'eve')).status, 404);
  const answer = await lab.submit(`${ADMIN}/stop`, {}, { person: 'eve' });
  assert.equal(answer.status, 404);
});
