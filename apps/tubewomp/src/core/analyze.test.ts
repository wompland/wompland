import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzePipe, PipeInvalidError, planPipe } from './analyze.ts';
import { blogrollPipe, chain, edge, map, publish, source, transform } from './pipe-fixtures.ts';

function messages(pipe: Parameters<typeof analyzePipe>[0]): string[] {
  return analyzePipe(pipe).issues.map((issue) => issue.message);
}

describe('analyzePipe', () => {
  it('accepts the blogroll pipe and orders its blocks', () => {
    const analysis = analyzePipe(blogrollPipe());
    assert.deepEqual(analysis.issues, []);
    assert.deepEqual(analysis.order, ['src', 'fetch', 'links', 'feeds', 'opml', 'pub']);
  });

  it('gives a map block list ports from its step', () => {
    const analysis = analyzePipe(blogrollPipe());
    assert.deepEqual(analysis.ports.feeds, {
      inputs: { in: { format: 'url', list: true } },
      outputs: { out: { format: 'subscription', list: true } },
    });
  });

  it('reports a cycle', () => {
    const pipe = chain(transform('a', 'fetch'), transform('b', 'links'));
    pipe.blocks.push(map('c', 'fetch'));
    pipe.edges.push(edge('b', 'c'), edge('c', 'a'));
    const analysis = analyzePipe(pipe);
    assert.ok(
      analysis.issues.some((issue) => issue.message === 'Blocks "a", "b", "c" form a cycle'),
    );
    assert.deepEqual(analysis.order, []);
  });

  it('reports an edge to a block that does not exist', () => {
    const pipe = chain(source('src', 'https://a.example/'), transform('fetch', 'fetch'));
    pipe.edges.push(edge('fetch', 'ghost'));
    assert.ok(messages(pipe).includes('Edge ends at unknown block "ghost"'));
  });

  it('reports an edge from a port the block does not have', () => {
    const pipe = chain(source('src', 'https://a.example/'), transform('fetch', 'fetch'));
    pipe.edges[0] = edge('src', 'fetch', { from: 'html' });
    assert.ok(messages(pipe).includes('Block "src" has no output "html"'));
  });

  it('reports an edge into a port the block does not have', () => {
    const pipe = chain(source('src', 'https://a.example/'), transform('fetch', 'fetch'));
    pipe.edges[0] = edge('src', 'fetch', { to: 'url' });
    assert.ok(messages(pipe).includes('Block "fetch" has no input "url"'));
  });

  it('reports an edge that breaks the edge rule', () => {
    const pipe = chain(source('src', 'https://a.example/'), transform('links', 'links'));
    assert.ok(messages(pipe).includes('Cannot connect url to html'));
  });

  it('reports an input with no edge and one with two', () => {
    const pipe = chain(source('a', 'https://a.example/'), transform('fetch', 'fetch'));
    pipe.blocks.push(source('b', 'https://b.example/'), transform('lonely', 'fetch'));
    pipe.edges.push(edge('b', 'fetch'));
    const found = messages(pipe);
    assert.ok(found.includes('Input "in" of block "fetch" has 2 edges'));
    assert.ok(found.includes('Input "in" of block "lonely" is not connected'));
  });

  it('reports invalid step config on the block', () => {
    const pipe = chain(transform('x', 'xpath-links', { expression: '' }));
    const [issue] = analyzePipe(pipe).issues;
    assert.equal(issue?.block, 'x');
    assert.match(issue?.message ?? '', /^Invalid xpath-links config/);
  });

  it('reports a map over a step that already takes a list', () => {
    const pipe = chain(map('m', 'links'));
    pipe.blocks[0] = { ...pipe.blocks[0]!, step: { transformer: 'opml', config: {} } } as never;
    assert.match(messages(pipe)[0] ?? '', /opml cannot be mapped/);
  });

  it('reports duplicate block ids and slugs', () => {
    const pipe = chain(source('a', 'https://a.example/'), publish('p', 'same'));
    pipe.blocks.push(source('a', 'https://b.example/'), publish('q', 'same'));
    pipe.edges.push(edge('a', 'q'));
    const found = messages(pipe);
    assert.ok(found.includes('Duplicate block id "a"'));
    assert.ok(found.includes('Slug "same" is published twice'));
  });

  it('planPipe throws every issue at once', () => {
    const pipe = chain(source('src', 'https://a.example/'), transform('links', 'links'));
    assert.throws(
      () => planPipe(pipe),
      (error) => error instanceof PipeInvalidError && error.issues.length === 1,
    );
  });
});
