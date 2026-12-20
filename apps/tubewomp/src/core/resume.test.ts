import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { blogrollPipe, edge, publish, source, transform } from './pipe-fixtures.ts';
import type { Block, BlockId, Pipe, PipeDraft } from './pipe.ts';
import { possibleStarts, reusedResults } from './resume.ts';
import type { BlockResult, Run } from './run.ts';
import { finishedRun, queuedRun, startedRun } from './run.ts';

/** A run of the pipe in which every block succeeded. */
function completeRun(draft: PipeDraft): Run {
  const pipe: Pipe = { id: 'p', ...draft };
  const results: Record<BlockId, BlockResult> = {};
  for (const { id } of pipe.blocks) {
    results[id] = { status: 'succeeded', outputs: {}, fingerprint: id };
  }
  const started = startedRun(queuedRun('r', pipe, 'manual'), '2026-01-01T00:00:00Z');
  return finishedRun(started, results, '2026-01-01T00:01:00Z');
}

function replaceBlock(pipe: PipeDraft, replacement: Block): PipeDraft {
  const blocks = pipe.blocks.map((block) => (block.id === replacement.id ? replacement : block));
  return { ...pipe, blocks };
}

describe('possibleStarts', () => {
  const pipe = blogrollPipe();
  const everyBlock = pipe.blocks.map((block) => block.id);

  it('is every block of a pipe that has not changed since its run', () => {
    assert.deepEqual(possibleStarts(pipe, completeRun(pipe)), everyBlock);
  });

  it('is only the first block of a pipe that has not run', () => {
    assert.deepEqual(possibleStarts(pipe, undefined), ['src']);
  });

  it('ends at an edited block', () => {
    const edited = replaceBlock(pipe, transform('opml', 'opml', { title: 'Renamed' }));
    assert.deepEqual(possibleStarts(edited, completeRun(pipe)), everyBlock.slice(0, -1));
  });

  it('ends at a block that something else now feeds', () => {
    const rewired = {
      ...pipe,
      blocks: [...pipe.blocks, source('other', 'https://other.example/')],
      edges: [...pipe.edges.filter(({ to }) => to.block !== 'fetch'), edge('other', 'fetch')],
    };
    assert.deepEqual(possibleStarts(rewired, completeRun(pipe)), ['other']);
  });

  it('takes a run from before definitions were recorded only for the same pipe', () => {
    const { blockDefinitions: _unrecorded, ...oldRun } = completeRun(pipe);
    assert.deepEqual(possibleStarts(pipe, oldRun), everyBlock);
    const edited = replaceBlock(pipe, transform('opml', 'opml', { title: 'Renamed' }));
    assert.deepEqual(possibleStarts(edited, oldRun), ['src']);
  });
});

describe('reusedResults', () => {
  it('keeps the blocks on other branches as well as those before the start', () => {
    const pipe = blogrollPipe();
    const branched: PipeDraft = {
      ...pipe,
      blocks: [...pipe.blocks, publish('page', 'page')],
      edges: [...pipe.edges, edge('fetch', 'page')],
    };
    const reused = reusedResults(branched, 'opml', completeRun(branched));
    assert.deepEqual(Object.keys(reused ?? {}), ['src', 'fetch', 'links', 'feeds', 'page']);
  });
});
