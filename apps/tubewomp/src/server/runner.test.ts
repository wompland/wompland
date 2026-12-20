import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { droppedItems } from '../core/dropped-items.ts';
import { blogrollPipe } from '../core/pipe-fixtures.ts';
import type { Pipe, PipeDraft } from '../core/pipe.ts';
import { fixture, stubContext } from '../core/testing.ts';
import { ConflictError } from './errors.ts';
import { Runner } from './runner.ts';
import { LOCAL_OWNER, ownerId, Store } from './store.ts';

const pages = {
  'https://blogroll.example/': fixture('blogroll.html'),
  'https://alice.example/': fixture('site-rss.html'),
  'https://bob.example/blog/': fixture('site-atom.html'),
};

let store: Store;
let runner: Runner;

beforeEach(() => {
  store = new Store(':memory:');
  runner = new Runner({ store, fetch: stubContext(pages).fetch });
});

afterEach(() => store.close());

/** The blogroll pipe with its fetch block set to stop when unchanged. */
function stoppingPipe(): PipeDraft {
  const pipe = blogrollPipe();
  return {
    ...pipe,
    blocks: pipe.blocks.map((block) =>
      block.id === 'fetch' ? { ...block, stopWhenUnchanged: true } : block,
    ),
  };
}

function withOpmlTitle(pipe: Pipe, title: string): Pipe {
  return {
    ...pipe,
    blocks: pipe.blocks.map((block) =>
      block.id === 'opml' && block.type === 'transform'
        ? { ...block, step: { ...block.step, config: { title } } }
        : block,
    ),
  };
}

/** A runner whose fetches of one site never answer, and a way to wait until it is asked for. */
function stuckRunner(limitMs?: number) {
  const served = stubContext(pages);
  const asked = Promise.withResolvers<void>();
  const stuck = new Runner({
    store,
    ...(limitMs !== undefined && { limitMs }),
    fetch: (input, init) => {
      if (input !== 'https://alice.example/') return served.fetch(input, init);
      asked.resolve();
      return new Promise((_resolve, reject) => {
        const { signal } = init ?? {};
        signal?.addEventListener('abort', () => reject(signal.reason as Error));
      });
    },
  });
  return { stuck, asked: asked.promise };
}

describe('Runner', () => {
  it('stops a run by hand, publishing nothing and saying how far it got', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    const { stuck, asked } = stuckRunner();
    const running = stuck.request(pipe.id, 'manual');
    await asked;
    await new Promise((resolve) => setTimeout(resolve, 50)); // the other two sites answer
    stuck.stop(pipe.id);
    const run = await running;
    assert.equal(run.status, 'stopped');
    assert.equal(run.error, undefined);
    const mapped = Object.values(run.blocks).find((block) => block.status === 'failed');
    assert.match(mapped?.error ?? '', /^Got through 2 of 3 items/);
    assert.equal(run.blocks.pub?.status, 'skipped');
    assert.equal(store.findPublished(pipe.id, 'blogroll.opml'), undefined);
    assert.deepEqual(store.listRuns(pipe.id, 1)[0]?.status, 'stopped');
    stuck.stop(pipe.id); // nothing is running, so nothing happens
  });

  it('logs what a run did, for anyone who asks during it or after', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    assert.deepEqual(runner.logAfter(pipe.id, 0), []);
    await runner.request(pipe.id, 'manual');
    const lines = runner.logAfter(pipe.id, 0);
    const text = lines.map((line) => line.text);
    assert.equal(text[0], 'Run started (manual)');
    assert.equal(text.at(-1), 'Run succeeded');
    assert.ok(text.includes('fetch: succeeded: html document'));
    const aboutItems = text.filter(
      (line) => line.includes('alice.example') || line.includes('dropped'),
    );
    assert.match(
      aboutItems.join('\n'),
      /: https:\/\/alice\.example\/ → ".+" https:\/\/alice\.example\/feed\.xml/,
    );
    assert.match(aboutItems.join('\n'), /: https:\/\/\S+ dropped: GET .* returned 404/);

    const third = lines[2]?.seq ?? 0;
    assert.deepEqual(runner.logAfter(pipe.id, third), lines.slice(3));
    await runner.request(pipe.id, 'schedule');
    const next = runner.logAfter(pipe.id, lines.at(-1)?.seq ?? 0);
    assert.equal(next[0]?.text, 'Run started (schedule)');
    assert.equal(next.length, runner.logAfter(pipe.id, 0).length);
  });

  it('fails a run that takes too long', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    const run = await stuckRunner(60).stuck.request(pipe.id, 'manual');
    assert.equal(run.status, 'failed');
    assert.match(run.error ?? '', /^Ran out of time/);
  });

  it('marks runs that a restart cut off as failed', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    const { stuck, asked } = stuckRunner();
    const running = stuck.request(pipe.id, 'manual');
    await asked;
    assert.equal(store.listRuns(pipe.id, 1)[0]?.status, 'running');
    store.failInterruptedRuns();
    const [run] = store.listRuns(pipe.id, 1);
    assert.equal(run?.status, 'failed');
    assert.match(run.error ?? '', /restarted/);
    stuck.stop(pipe.id);
    await running;
  });

  it('looks feeds up once, and again for a run-all run', async () => {
    const context = stubContext({
      ...pages,
      'https://alice.example/feed.xml': fixture('alice-feed.xml'),
    });
    const asked = () => context.requested.filter((url) => url === 'https://alice.example/').length;
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    const runner = new Runner({ store, fetch: context.fetch });
    await runner.request(pipe.id, 'manual');
    await runner.request(pipe.id, 'schedule');
    assert.equal(asked(), 1);
    await runner.request(pipe.id, 'run-all');
    assert.equal(asked(), 2);
  });

  it('tells how far a run has got, and nothing once it has ended', async () => {
    const answer = Promise.withResolvers<void>();
    const served = stubContext(pages);
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    const slow = new Runner({
      store,
      fetch: async (input, init) => {
        if (input === 'https://alice.example/') await answer.promise;
        return served.fetch(input, init);
      },
    });
    assert.equal(slow.progress(pipe.id), undefined);
    const finished = slow.request(pipe.id, 'manual');
    assert.equal(slow.progress(pipe.id)?.blocks.pub?.status, 'waiting');
    const mapBlock = pipe.blocks.find((block) => block.type === 'map')?.id ?? '';
    const mapped = () => slow.progress(pipe.id)?.blocks[mapBlock];
    const twoDone = { status: 'running', items: { total: 3, done: 2, dropped: 1 } };
    for (let i = 0; i < 200 && JSON.stringify(mapped()) !== JSON.stringify(twoDone); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.deepEqual(mapped(), twoDone);
    assert.equal(slow.progress(pipe.id)?.blocks.fetch?.status, 'succeeded');
    answer.resolve();
    const run = await finished;
    assert.equal(run.status, 'succeeded');
    assert.equal(slow.progress(pipe.id), undefined);
  });

  it('halts a scheduled run whose stopping block did not change', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    await runner.request(pipe.id, 'schedule');
    const second = await runner.request(pipe.id, 'schedule');
    assert.equal(second.status, 'succeeded');
    assert.equal(second.blocks.fetch?.status, 'unchanged');
    assert.equal(second.blocks.pub?.status, 'halted');
  });

  it('keeps the last published body when the publish block halted', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    const first = await runner.request(pipe.id, 'schedule');
    await runner.request(pipe.id, 'schedule');
    assert.equal(store.findPublished(pipe.id, 'blogroll.opml')?.runId, first.id);
  });

  it('announces a published OPML list only when a run changes it', async () => {
    const announced: string[] = [];
    const announcing = new Runner({
      store,
      fetch: stubContext(pages).fetch,
      rssCloud: {
        pleaseNotifyUrl: 'https://cloud.example/pleaseNotify',
        linkHeader: () => '',
        announceChange: (path) => announced.push(path),
      },
    });
    const ada = ownerId('id-ada');
    store.recordUsername(ada, 'ada', 1);
    const pipe = store.createPipe(ada, blogrollPipe());
    await announcing.request(pipe.id, 'manual');
    await announcing.request(pipe.id, 'manual');
    assert.deepEqual(announced, ['/p/ada/blogroll.opml']);
    assert.match(
      store.findPublished(pipe.id, 'blogroll.opml')?.body ?? '',
      /<source:cloud>https:\/\/cloud\.example\/pleaseNotify</,
    );
    store.updatePipe(ada, withOpmlTitle(pipe, 'Renamed'));
    await announcing.request(pipe.id, 'manual');
    assert.equal(announced.length, 2);
  });

  it('halts a manual run when nothing changed', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    await runner.request(pipe.id, 'manual');
    const manual = await runner.request(pipe.id, 'manual');
    assert.equal(manual.blocks.fetch?.status, 'unchanged');
    assert.equal(manual.blocks.pub?.status, 'halted');
  });

  it('runs every block of a run-all run', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    await runner.request(pipe.id, 'schedule');
    const all = await runner.request(pipe.id, 'run-all');
    assert.equal(all.blocks.fetch?.status, 'succeeded');
    assert.equal(all.blocks.pub?.status, 'succeeded');
  });

  it('does not halt on a run of the pipe from before it was edited', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    await runner.request(pipe.id, 'schedule');
    store.updatePipe(LOCAL_OWNER, withOpmlTitle(pipe, 'Renamed'));
    const edited = await runner.request(pipe.id, 'schedule');
    assert.equal(edited.blocks.fetch?.status, 'succeeded');
    assert.equal(edited.blocks.pub?.status, 'succeeded');
  });

  it('halts after the pipe was only moved on the canvas', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    await runner.request(pipe.id, 'schedule');
    const moved = pipe.blocks.map((block) => ({ ...block, position: { x: 9, y: 9 } }));
    store.updatePipe(LOCAL_OWNER, { ...pipe, blocks: moved });
    const second = await runner.request(pipe.id, 'schedule');
    assert.equal(second.blocks.pub?.status, 'halted');
  });

  it('runs from a block, keeping the results of the blocks before it', async () => {
    const { fetch, requested } = stubContext(pages);
    const counting = new Runner({ store, fetch });
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    await counting.request(pipe.id, 'manual');
    const fetched = requested.length;
    store.updatePipe(LOCAL_OWNER, withOpmlTitle(pipe, 'Renamed'));
    const run = await counting.request(pipe.id, 'manual', 'opml');
    assert.equal(run.status, 'succeeded');
    assert.equal(requested.length, fetched);
    assert.equal(run.blocks.feeds?.status, 'reused');
    assert.equal(droppedItems(run), 0);
    assert.equal(run.blocks.opml?.status, 'succeeded');
    assert.match(store.findPublished(pipe.id, 'blogroll.opml')?.body ?? '', /Renamed/);
  });

  it('runs from a block after runs that halted', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    await runner.request(pipe.id, 'manual');
    const halted = await runner.request(pipe.id, 'manual');
    assert.equal(halted.blocks.feeds?.status, 'halted');
    const run = await runner.request(pipe.id, 'manual', 'opml');
    assert.equal(run.blocks.pub?.status, 'succeeded');
  });

  it('halts a run that follows one from a block, when nothing changed', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, stoppingPipe());
    await runner.request(pipe.id, 'manual');
    store.updatePipe(LOCAL_OWNER, withOpmlTitle(pipe, 'Renamed'));
    await runner.request(pipe.id, 'manual', 'opml');
    const next = await runner.request(pipe.id, 'schedule');
    assert.equal(next.blocks.fetch?.status, 'unchanged');
  });

  it('refuses to run from a block when an earlier one has no result that fits', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    assert.throws(() => runner.request(pipe.id, 'manual', 'pub'), ConflictError);
    await runner.request(pipe.id, 'manual');
    store.updatePipe(LOCAL_OWNER, withOpmlTitle(pipe, 'Renamed'));
    assert.throws(() => runner.request(pipe.id, 'manual', 'pub'), ConflictError);
    assert.equal(store.listRuns(pipe.id, 10).length, 1);
  });
});
