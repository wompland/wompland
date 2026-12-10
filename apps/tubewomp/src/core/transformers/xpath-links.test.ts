import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixture, htmlFixture, stubContext } from '../testing.ts';
import { xpathLinksTransformer } from './xpath-links.ts';

const blogroll = {
  format: 'html',
  list: false,
  data: htmlFixture('blogroll.html', 'https://blogroll.example/'),
} as const;

async function select(expression: string, input: 'html' | 'xml' = 'html'): Promise<unknown> {
  const value =
    input === 'html'
      ? blogroll
      : ({ format: 'xml', list: false, data: { xml: fixture('subscriptions.opml') } } as const);
  const outputs = await xpathLinksTransformer.run(
    { in: value },
    { expression, input },
    stubContext({}),
  );
  return outputs.out?.data;
}

describe('xpath-links transformer', () => {
  it('selects href attributes in tag-soup HTML, ignoring tag case', async () => {
    assert.deepEqual(await select("//UL[contains(@class, 'blogroll')]/li/a/@href"), [
      'https://alice.example/',
      'https://bob.example/blog/',
      'https://blogroll.example/people/carol/',
    ]);
  });

  it('reads the href of selected elements', async () => {
    assert.deepEqual(await select('//table//a'), ['https://erin.example/']);
  });

  it('finds a link inside a paragraph the parser had to close', async () => {
    assert.deepEqual(await select("//p/a[starts-with(@href, 'https://dave')]"), [
      'https://dave.example/?ref=roll&x=1',
    ]);
  });

  it('does not see links inside script text', async () => {
    assert.deepEqual(await select("//a[contains(@href, 'script.example')]"), []);
  });

  it('reads camelCase attributes in XML', async () => {
    assert.deepEqual(await select('//outline/@xmlUrl', 'xml'), [
      'https://alice.example/feed.xml',
      'https://bob.example/atom.xml',
      'https://carol.example/rss',
    ]);
  });

  it('rejects an expression that does not select nodes', async () => {
    await assert.rejects(select('count(//a)'), /XPath "count\(\/\/a\)" must select nodes/);
  });

  it('declares its input port from the config', () => {
    assert.deepEqual(xpathLinksTransformer.ports({ expression: '//a', input: 'xml' }).inputs, {
      in: { format: 'xml', list: false },
    });
  });
});
