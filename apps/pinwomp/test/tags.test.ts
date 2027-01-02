import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Lab, type Person } from './lab.ts';

let lab: Lab;
let ada: Person;

beforeEach(async () => {
  lab = new Lab();
  ada = lab.person('ada');
  await ada.save('one', { tags: 'js, javascript' });
  await ada.save('two', { tags: 'js', readLater: 'on' });
  await ada.save('three');
});
afterEach(() => lab.stop());

/** Each tag in the cloud with its count. */
async function cloud(path = '/tags'): Promise<Record<string, number>> {
  const shown = (await ada.read(path)).matchAll(/>([^<>]+)<\/a\s*>\s*<span[^>]*>(\d+)<\/span/g);
  return Object.fromEntries([...shown].map(([, tag = '', count]) => [tag, Number(count)]));
}

describe('the tag cloud', () => {
  it('counts the pins with each tag, and those without', async () => {
    assert.deepEqual(await cloud(), { javascript: 1, js: 2 });
    assert.match(await ada.read('/tags'), /href="\/pins\?untagged=1"[^]*1 pin without tags/);
  });

  it('can count only pins to read', async () => {
    assert.deepEqual(await cloud('/tags?show=unread'), { js: 1 });
    assert.match(await ada.read('/tags?show=unread'), /href="\/pins\?tag=js&amp;show=unread"/);
  });

  it('says that no pin to read has a tag, when other pins have', async () => {
    await ada.submit(`/pins/${await ada.idOf('two')}/read`);
    assert.match(await ada.read('/tags?show=unread'), /None of your pins to read has a tag/);
  });
});

describe('merging tags', () => {
  it('leaves a pin that had both with one', async () => {
    const response = await ada.submit('/tags/merge', { sources: 'JS, ', target: 'javascript' });
    assert.equal(response.headers.get('location'), '/tags');
    assert.deepEqual(await cloud(), { javascript: 2 });
  });

  it('renames a tag when the target is new, also on private pins', async () => {
    await ada.save('diary', { tags: 'js', isPrivate: 'on' });
    await ada.submit('/tags/merge', { sources: 'js', target: 'ecmascript' });
    assert.deepEqual(await cloud(), { ecmascript: 2, javascript: 1 });
    assert.deepEqual(await ada.titles('/private?tag=ecmascript'), ['diary']);
  });

  it('changes nothing of other people', async () => {
    const eve = lab.person('eve');
    await eve.save('one', { tags: 'js' });
    await ada.submit('/tags/merge', { sources: 'js', target: 'javascript' });
    assert.deepEqual(await eve.titles('/pins?tag=js'), ['one']);
  });

  it('first says how many pins change, each counted once', async () => {
    await ada.save('diary', { tags: 'js', isPrivate: 'on' });
    const review = await ada.read('/tags/merge/review?sources=js,+JavaScript&target=ecmascript');
    assert.match(
      review,
      /<strong>ecmascript<\/strong> in place of <strong>js, javascript<\/strong> on\s+3 pins/,
    );
    assert.match(review, /name="sources" value="js, javascript"/);
    assert.deepEqual(await cloud(), { javascript: 1, js: 2 });
  });

  it('goes back to the form with the same tags', async () => {
    const review = await ada.read('/tags/merge/review?sources=js&target=a%26b');
    const [, back = ''] = /href="(\/tags\/merge[^"]*)"/.exec(review) ?? [];
    const form = await ada.read(back.replaceAll('&amp;', '&'));
    assert.match(form, /value="js"/);
    assert.match(form, /value="a&amp;b"/);
  });

  it('says what is wrong before asking for a yes', async () => {
    const response = await ada.open('/tags/merge/review?sources=nope&target=x');
    assert.equal(response.status, 400);
    assert.match(await response.text(), /id="sources-error">[^<]*No pin has the tag “nope”/);
  });

  it('says what is wrong, and changes nothing', async () => {
    for (const [sources, target, problem] of [
      ['', 'x', /id="sources-error">[^<]*at least one tag/],
      ['js', ' ', /id="target-error">[^<]*merge into/],
      ['js', 'a,b', /id="target-error">[^<]*no commas/],
      ['js', 'JS', /id="target-error">[^<]*into itself/],
      ['js, nope', 'x', /id="sources-error">[^<]*No pin has the tag “nope”/],
    ] as const) {
      const response = await ada.submit('/tags/merge', { sources, target });
      assert.equal(response.status, 400);
      assert.match(await response.text(), problem);
    }
    assert.deepEqual(await cloud(), { javascript: 1, js: 2 });
  });
});
