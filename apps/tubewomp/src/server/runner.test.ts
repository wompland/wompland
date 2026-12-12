import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { blogrollPipe } from '../core/pipe-fixtures.ts';
import type { Pipe, PipeDraft } from '../core/pipe.ts';
import { fixture, stubContext } from '../core/testing.ts';
import { Runner } from './runner.ts';
import { LOCAL_OWNER, Store } from './store.ts';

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

describe('Runner', () => {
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
});
