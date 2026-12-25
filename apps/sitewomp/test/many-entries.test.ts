import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Worker } from 'node:worker_threads';

import { TakenPaths } from '../src/content/addresses.ts';
import { ContentFiles } from '../src/content/content-files.ts';
import type { Publisher } from '../src/publisher.ts';
import type { SiteEditor } from '../src/site-editor.ts';
import type { Site } from '../src/site.ts';

const MANY = 1000;
/** Entries that take long to read, so that there can be fewer. */
const SLOW = 200;
const LONG = 15_000;
const LONG_BASE = 'x'.repeat(200_000);
const TAGS = Array.from({ length: 3000 }, (_, at) => at).join(',');

const from = (path: string) => JSON.stringify(new URL(`../src/${path}`, import.meta.url).href);

/** Runs code that gives its answer to `done`, with less memory than the server gives it. */
const inLittleMemory = <T>(code: string): Promise<T> => {
  const start =
    "const done = (answer) => require('node:worker_threads').parentPort.postMessage(answer);";
  const worker = new Worker(`${start} (async () => { ${code} })();`, {
    eval: true,
    resourceLimits: { maxOldGenerationSizeMb: 150 },
  });
  return new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
};

/** Lists the entries of a collection as a page does. */
const list = (
  many: number,
  frontMatter: string,
  take: string,
  length = 0,
): Promise<{ count: number; turns: number }> => {
  return inLittleMemory(`
      const { Collections } = await import(${from('content/collections.ts')});
      const { pagePathOf } = await import(${from('content/addresses.ts')});
      const { summaryOf } = await import(${from('ui/entry-summary.ts')});
      const collection = { type: 'posts', folder: 'posts', fields: {} };
      const now = Temporal.Now.instant();
      // Each text is made when its turn comes, so that only what the list keeps of it stays.
      const files = {
        *[Symbol.iterator]() {
          for (let at = 0; at < ${many}; at++) {
            const text = ${JSON.stringify(`---\n${frontMatter}\n---\nText `)} + at + 'x'.repeat(${length});
            yield [at + '.md', { version: 'v', size: 1, text }];
          }
        },
      };
      let turns = 0;
      const others = setInterval(() => turns++, 1);
      const taken = await new Collections({ list: async () => files }).list(
        {}, collection, (entry) => ${take},
      );
      clearInterval(others);
      done({ count: taken.length, turns });
  `);
};

/** Lists the posts of sites that each have about as much text as a site can have. */
const listSites = (folder: string, lists: string): Promise<number[]> =>
  inLittleMemory(`
      const { Collections } = await import(${from('content/collections.ts')});
      const { ContentFiles } = await import(${from('content/content-files.ts')});
      const { summaryOf } = await import(${from('ui/entry-summary.ts')});
      const now = Temporal.Now.instant();
      const { Turns } = await import(${from('turns.ts')});
      const turns = new Turns();
      const publisher = {
        isBusy: () => false,
        withWorkspace: (site, work) => turns.take(() => work(${JSON.stringify(folder)})),
      };
      const collections = new Collections(new ContentFiles({ publisher }));
      const list = async (name) => {
        const collection = { type: 'posts', folder: 'posts', fields: {} };
        return (await collections.list({ name }, collection, (entry) => ${SUMMARY})).length;
      };
      done(${lists});
  `);

const SUMMARY = 'summaryOf(collection, entry, now)';
const lists: [string, number, string, string][] = [
  ['a long value that no list shows', MANY, `summary: "${'x'.repeat(LONG)}"`, SUMMARY],
  ['a long title', MANY, `title: "${'x'.repeat(LONG)}"`, SUMMARY],
  [
    'a long address',
    MANY,
    `permalink: "/${'x'.repeat(LONG)}/"`,
    'pagePathOf(collection, entry, "")',
  ],
  ['a long address of what it is about', MANY, `like-of: "https://${'x'.repeat(LONG)}/"`, SUMMARY],
  [
    'one long tag that it names many times',
    MANY,
    `tags: [&a "${'x'.repeat(LONG)}"${', *a'.repeat(29)}]`,
    SUMMARY,
  ],
  ['many tags', SLOW, `tags: [${TAGS}]`, SUMMARY],
];

for (const [what, many, frontMatter, take] of lists) {
  it(`a list of many entries with ${what} fits in memory, and lets others in between`, async () => {
    const { count, turns } = await list(many, frontMatter, take);
    assert.equal(count, many);
    assert.ok(turns > 20, `${turns} turns for others`);
  });
}

it('a list of addresses fits in memory when all of them start with a long text', async () => {
  const take = `pagePathOf({ type: 'wiki' }, entry, '${LONG_BASE}' + entry.name)`;
  const { count } = await list(MANY, 'draft: true', take);
  assert.equal(count, MANY);
});

it('looks up an address with many slashes at once', () => {
  const paths = Array.from({ length: 20 }, (_, at) => `/a${'/'.repeat(15_000)}${at}`);
  const start = performance.now();
  assert.ok(new TakenPaths([...paths, '//about//']).has('/about/index.html'));
  assert.ok(performance.now() - start < 200);
});

describe('long texts', () => {
  const FILES = 60;
  const folder = mkdtempSync(join(tmpdir(), 'sitewomp-long-'));
  before(() => {
    mkdirSync(join(folder, 'posts'));
    // One such letter makes a text need two bytes for each of the others.
    const text = `---\ntags: [${TAGS}]\n---\n中${'x'.repeat(240_000)}`;
    for (let at = 0; at < FILES; at++) writeFileSync(join(folder, 'posts', `${at}.md`), text);
  });
  after(() => rmSync(folder, { recursive: true }));

  it('do not stay in memory with the few words that a list shows', async () => {
    const { count } = await list(MANY, 'title: A few words about the sea', SUMMARY, 200_000);
    assert.equal(count, MANY);
  });

  it('of many sites fit in memory one after the other', async () => {
    const lists = 'await Array.fromAsync({ length: 8 }, (_, at) => list(`site-${at}`))';
    assert.deepEqual(await listSites(folder, lists), Array(8).fill(FILES));
  });

  it('count while the site has them, and are refused when they are too many', async () => {
    const site = { name: 'one' } as unknown as Site;
    const root = mkdtempSync(join(folder, 'site-'));
    const write = (name: string, count: number) => {
      mkdirSync(join(root, 'posts'));
      for (let at = 0; at < count; at++) {
        writeFileSync(join(root, 'posts', `${name}-${at}.md`), 'x'.repeat(250_000));
      }
    };
    const publisher = {
      isBusy: () => false,
      withWorkspace: (_: Site, work: (root: string) => unknown) => work(root),
    } as unknown as Publisher;
    const files = new ContentFiles({ publisher, editor: {} as SiteEditor });
    for (const name of ['before', 'after']) {
      write(name, 40);
      assert.equal((await files.list(site, 'posts', '.md')).size, 40);
      rmSync(join(root, 'posts'), { recursive: true });
    }
    write('many', 70);
    await assert.rejects(files.list(site, 'posts', '.md'), /too much text/);
  });
});
