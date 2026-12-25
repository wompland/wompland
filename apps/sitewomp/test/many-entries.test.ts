import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Worker } from 'node:worker_threads';

const MANY = 1000;
/** Entries that take long to read, so that there can be fewer. */
const SLOW = 200;
const LONG = 15_000;

/** Lists the entries of a collection as a page does, with less memory than the server gives it. */
const list = (
  many: number,
  frontMatter: string,
  take: string,
): Promise<{ count: number; turns: number }> => {
  const from = (path: string) => JSON.stringify(new URL(`../src/${path}`, import.meta.url).href);
  const code = `
    const { parentPort } = require('node:worker_threads');
    (async () => {
      const { Collections } = await import(${from('content/collections.ts')});
      const { pagePathOf } = await import(${from('content/addresses.ts')});
      const { summaryOf } = await import(${from('ui/entry-summary.ts')});
      const collection = { type: 'posts', folder: 'posts', fields: {} };
      const now = Temporal.Now.instant();
      const text = ${JSON.stringify(`---\n${frontMatter}\n---\nText\n`)};
      const files = new Map(
        Array.from({ length: ${many} }, (_, at) => [at + '.md', { version: 'v', size: 1, text }]),
      );
      let turns = 0;
      const others = setInterval(() => turns++, 1);
      const taken = await new Collections({ list: async () => files }).list(
        {}, collection, (entry) => ${take},
      );
      clearInterval(others);
      parentPort.postMessage({ count: taken.length, turns });
    })();`;
  const worker = new Worker(code, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 150 } });
  return new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
};

const SUMMARY = 'summaryOf(collection, entry, now)';
const lists: [string, number, string, string][] = [
  ['a long title', MANY, `title: "${'x'.repeat(LONG)}"`, SUMMARY],
  [
    'a long address',
    MANY,
    `permalink: "/${'x'.repeat(LONG)}/"`,
    'pagePathOf(collection, entry, "")',
  ],
  ['a long address of what it is about', MANY, `like-of: "https://${'x'.repeat(LONG)}/"`, SUMMARY],
  ['many tags', SLOW, `tags: [${Array.from({ length: 3000 }, (_, at) => at).join(',')}]`, SUMMARY],
];

for (const [what, many, frontMatter, take] of lists) {
  it(`a list of many entries with ${what} fits in memory, and lets others in between`, async () => {
    const { count, turns } = await list(many, frontMatter, take);
    assert.equal(count, many);
    assert.ok(turns > 20, `${turns} turns for others`);
  });
}
