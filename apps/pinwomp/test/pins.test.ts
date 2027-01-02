import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { APP_URL, Lab, type Person } from './lab.ts';

let lab: Lab;
let ada: Person;

beforeEach(() => {
  lab = new Lab();
  ada = lab.person('ada');
});
afterEach(() => lab.stop());

describe('saving a pin', () => {
  it('shows it in the list with all it has', async () => {
    const response = await ada.submit('/pins', {
      url: 'https://example.com/a?b=1&c=2',
      title: ' Fish &\n chips ',
      description: 'With <salt>',
      tags: 'Food, food , sea side,',
      readLater: 'on',
    });
    assert.equal(response.headers.get('location'), '/pins');
    const page = await ada.read('/pins');
    assert.match(page, /href="https:\/\/example\.com\/a\?b=1&amp;c=2"/);
    assert.match(page, />Fish &amp; chips</);
    assert.match(page, /With &lt;salt&gt;/);
    assert.match(page, /href="\/pins\?tag=sea\+side"/);
    assert.equal(page.match(/href="\/pins\?tag=food"/g)?.length, 1);
    assert.match(page, /aria-label="Mark as read: Fish &amp; chips"/);
  });

  it('refuses what is no pin, and keeps what was typed', async () => {
    for (const [fields, problem] of [
      [{ url: 'javascript:alert(1)' }, /Enter a web address/],
      [{ title: ' ' }, /Enter a title/],
      [{ title: 'x'.repeat(201) }, /at most 200/],
      [{ description: 'x'.repeat(1001) }, /at most 1000/],
      [{ tags: 'x'.repeat(51) }, /at most 50/],
    ] as const) {
      const pin = { url: 'https://example.com/', title: 'A', description: 'kept', ...fields };
      const response = await ada.submit('/pins', pin);
      assert.equal(response.status, 400);
      assert.match(await response.text(), problem);
    }
    assert.deepEqual(await ada.titles(), []);
  });

  it('refuses a second pin of an address, and leads to the first', async () => {
    await ada.save('one');
    const id = await ada.idOf('one');
    const again = { url: 'https://EXAMPLE.com/one', title: 'Again' };
    const response = await ada.submit('/pins', again);
    assert.equal(response.status, 409);
    const page = await response.text();
    assert.match(page, new RegExp(`href="/pins/${id}/edit"`));
    assert.match(page, /value="Again"/);
  });

  it('fills in the form from the address, as the bookmarklet needs', async () => {
    const page = await ada.read('/pins/new?url=https%3A%2F%2Fexample.com%2F&title=Hi&tag=web');
    for (const value of ['https://example.com/', 'Hi', 'web']) {
      assert.match(page, new RegExp(`value="${value}"`));
    }
  });

  it('goes to the pin there is when the bookmarklet saves a page again', async () => {
    await ada.save('one');
    const response = await ada.open('/pins/new?url=https%3A%2F%2Fexample.com%2Fone');
    assert.equal(response.headers.get('location'), `/pins/${await ada.idOf('one')}/edit`);
  });

  it('refuses a form on another site', async () => {
    const pin = { url: 'https://example.com/', title: 'A' };
    assert.equal((await ada.submit('/pins', pin, 'https://evil.example')).status, 403);
    assert.equal((await ada.submit('/pins', pin, APP_URL)).status, 303);
  });
});

describe('a saved pin', () => {
  it('can be changed, and leads back to the same list', async () => {
    await ada.save('one', { tags: 'old' });
    const edit = `/pins/${await ada.idOf('one')}/edit?tag=old`;
    assert.match(await ada.read(edit), /value="old"/);
    const changed = { url: 'https://example.com/one', title: 'Uno', tags: 'new, old' };
    const response = await ada.submit(edit, changed);
    assert.equal(response.headers.get('location'), '/pins?tag=old');
    assert.deepEqual(await ada.titles('/pins?tag=new'), ['Uno']);
  });

  it('cannot take the address of another', async () => {
    await ada.save('one');
    await ada.save('two');
    const edit = `/pins/${await ada.idOf('two')}/edit`;
    const response = await ada.submit(edit, { url: 'https://example.com/one', title: 'two' });
    assert.equal(response.status, 409);
  });

  it('can be marked as read, also twice', async () => {
    await ada.save('one', { readLater: 'on', tags: 'kept' });
    const read = `/pins/${await ada.idOf('one')}/read`;
    await ada.submit(read);
    await ada.submit(read);
    assert.deepEqual(await ada.titles('/pins?show=unread'), []);
    assert.deepEqual(await ada.titles('/pins?show=read&tag=kept'), ['one']);
  });

  it('is deleted only after a question', async () => {
    await ada.save('one');
    const remove = `/pins/${await ada.idOf('one')}/delete`;
    assert.match(await ada.read(remove), /Delete this pin\?/);
    assert.deepEqual(await ada.titles(), ['one']);
    await ada.submit(remove);
    assert.deepEqual(await ada.titles(), []);
  });

  it('is out of reach for everyone else', async () => {
    await ada.save('one', { tags: 'secret' });
    const id = await ada.idOf('one');
    const eve = lab.person('eve');
    assert.deepEqual(await eve.titles(), []);
    assert.doesNotMatch(await eve.read('/tags'), /secret/);
    assert.equal(await eve.read('/lookup/pin?url=https://example.com/one'), '{}');
    assert.equal((await eve.open(`/pins/${id}/edit`)).status, 404);
    for (const action of ['edit', 'read', 'delete']) {
      const fields = { url: 'https://example.com/one', title: 'Eve' };
      assert.equal((await eve.submit(`/pins/${id}/${action}`, fields)).status, 404);
    }
    assert.deepEqual(await ada.titles(), ['one']);
    await eve.save('one');
  });
});

describe('the list', () => {
  it('finds pins that have every word somewhere, without case and accents', async () => {
    await ada.save('a', { title: 'Café guide', tags: 'paris' });
    await ada.save('b', { title: 'Cafe', description: 'in London' });
    await ada.save('c', { title: '100% wool_socks' });
    assert.deepEqual(await ada.titles('/pins?search=cafe'), ['Cafe', 'Café guide']);
    assert.deepEqual(await ada.titles('/pins?search=CAFE+pari'), ['Café guide']);
    assert.deepEqual(await ada.titles('/pins?search=example.com%2Fb'), ['Cafe']);
    assert.deepEqual(await ada.titles('/pins?search=%25'), ['100% wool_socks']);
    assert.deepEqual(await ada.titles('/pins?search=l_s'), ['100% wool_socks']);
  });

  it('takes a search with very many words', async () => {
    await ada.save('a');
    assert.deepEqual(await ada.titles(`/pins?search=${'a+'.repeat(2000)}`), ['a']);
  });

  it('suggests tags that a search could mean', async () => {
    await ada.save('a', { tags: 'webdev, cooking' });
    const page = await ada.read('/pins?search=web+dev');
    assert.match(page, /Matching tags:[^]*href="\/pins\?tag=webdev"/);
  });

  it('sorts and filters', async () => {
    await ada.save('b', { tags: 'x' });
    await ada.save('A');
    await ada.save('c', { readLater: 'on' });
    assert.deepEqual(await ada.titles(), ['c', 'A', 'b']);
    assert.deepEqual(await ada.titles('/pins?sort=oldest'), ['b', 'A', 'c']);
    assert.deepEqual(await ada.titles('/pins?sort=a-z'), ['A', 'b', 'c']);
    assert.deepEqual(await ada.titles('/pins?sort=z-a'), ['c', 'b', 'A']);
    assert.deepEqual(await ada.titles('/pins?untagged=1'), ['c', 'A']);
    assert.deepEqual(await ada.titles('/pins?show=unread'), ['c']);
    assert.deepEqual(await ada.titles('/pins?sort=nonsense&page=-1'), ['c', 'A', 'b']);
  });

  it('marks the pins to read', async () => {
    await ada.save('a', { readLater: 'on' });
    await ada.save('b');
    const page = await ada.read('/pins');
    assert.match(page, /To read:<\/span>\s*<a[^>]*>a</);
    assert.equal(page.match(/To read:/g)?.length, 1);
  });

  it('offers to sort only when it shows pins', async () => {
    await ada.save('a');
    assert.match(await ada.read('/pins'), /Sort and view/);
    assert.doesNotMatch(await ada.read('/pins?search=nothing'), /Sort and view/);
  });

  it('has pages of 25, and shows the last one for a page past it', async () => {
    for (let n = 1; n <= 26; n++) await ada.save(`p${n}`);
    assert.equal((await ada.titles()).length, 25);
    assert.deepEqual(await ada.titles('/pins?page=2'), ['p1']);
    assert.deepEqual(await ada.titles('/pins?page=9'), ['p1']);
    assert.match(await ada.read('/pins?sort=oldest'), /href="\/pins\?sort=oldest&amp;page=2"/);
  });
});

describe('a private pin', () => {
  beforeEach(async () => {
    await ada.save('diary', { tags: 'hidden', isPrivate: 'on' });
    await ada.save('news', { tags: 'open' });
  });

  it('shows only on the private page', async () => {
    assert.deepEqual(await ada.titles('/private'), ['diary']);
    assert.deepEqual(await ada.titles(), ['news']);
    assert.deepEqual(await ada.titles('/pins?search=diary'), []);
    for (const path of [
      '/pins',
      '/pins?search=hidd',
      '/pins/new',
      '/tags',
      '/tools/pinboard.json',
    ]) {
      assert.doesNotMatch(await ada.read(path), /value="hidden"|tag=hidden|diary/, path);
    }
  });

  it('moves between the two pages', async () => {
    const id = await ada.idOf('diary', '/private');
    assert.equal((await ada.open(`/pins/${id}/edit`)).status, 404);
    const fields = { url: 'https://example.com/diary', title: 'diary' };
    const response = await ada.submit(`/private/${id}/edit?sort=a-z`, fields);
    assert.equal(response.headers.get('location'), '/pins');
    assert.deepEqual(await ada.titles(), ['news', 'diary']);
  });

  it('starts as private in the form of that page', async () => {
    assert.match(await ada.read('/private/new'), /name="isPrivate"\s+checked/);
    assert.doesNotMatch(await ada.read('/pins/new'), /name="isPrivate"\s+checked/);
  });
});

describe('the script of the form', () => {
  it('hears whether an address is saved', async () => {
    await ada.save('one');
    const id = await ada.idOf('one');
    const answer = await ada.open('/lookup/pin?url=https://example.com/one');
    assert.deepEqual(await answer.json(), { id, edit: `/pins/${id}/edit` });
  });

  it('gets the details of a page, or why not', async () => {
    const failed = await ada.open('/lookup/page?url=https://example.com/');
    assert.equal(failed.status, 502);
    assert.deepEqual(await failed.json(), { error: 'Offline.' });
    lab.readPage = (url) => Promise.resolve({ title: `At ${url}`, description: 'About' });
    const answer = await ada.open('/lookup/page?url=https://example.com/');
    const details = { title: 'At https://example.com/', description: 'About' };
    assert.deepEqual(await answer.json(), details);
    assert.equal((await ada.open('/lookup/page?url=file:///etc/passwd')).status, 400);
  });
});

describe('someone who is not signed in', () => {
  it('sees what PinWomp is, and no pins', async () => {
    assert.match(await (await lab.visit('/')).text(), /PinWomp keeps the pages/);
    assert.equal((await lab.visit('/healthz')).status, 200);
    for (const path of ['/pins', '/private', '/tags', '/tools', '/lookup/page?url=https://a.com']) {
      assert.equal((await lab.visit(path)).status, 302, path);
    }
  });
});
