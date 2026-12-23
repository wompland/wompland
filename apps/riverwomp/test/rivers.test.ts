import { beforeEach, describe, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { ConflictError, NotFoundError } from '../src/errors.ts';
import { ownerId } from '../src/owner.ts';
import type { RiverDraft } from '../src/river-draft.ts';

const ada = ownerId('id-ada');
const bob = ownerId('id-bob');
const draft = (slug: string, opmlUrl = `https://${slug}.example/list.opml`): RiverDraft => ({
  opmlUrl,
  slug,
  title: null,
  description: null,
  isPrivate: false,
});

let store: Store;

beforeEach(() => {
  store = openStore(':memory:');
});

describe('rivers', () => {
  it('lists only the rivers the person added, oldest first', () => {
    store.rivers.create(ada, draft('news'));
    store.rivers.create(bob, draft('friends'));
    store.rivers.create(ada, draft('art'));
    expect(store.rivers.listFor(ada).map((river) => river.slug)).toEqual(['news', 'art']);
  });

  it('keeps every field of a river, and changes them all on update', () => {
    const { id } = store.rivers.create(ada, { ...draft('news'), title: 'News' });
    expect(store.rivers.getOwned(ada, id)).toMatchObject({
      opmlUrl: 'https://news.example/list.opml',
      slug: 'news',
      title: 'News',
      description: null,
    });
    const changed = { ...draft('papers'), title: null, description: 'Daily' };
    store.rivers.update(ada, id, changed);
    expect(store.rivers.getOwned(ada, id)).toMatchObject(changed);
  });

  it("does not find, change or delete someone else's river", () => {
    const { id } = store.rivers.create(ada, draft('news'));
    expect(() => store.rivers.getOwned(bob, id)).toThrow(NotFoundError);
    expect(() => store.rivers.update(bob, id, draft('mine'))).toThrow(NotFoundError);
    expect(() => store.rivers.delete(bob, id)).toThrow(NotFoundError);
    expect(store.rivers.getOwned(ada, id).slug).toBe('news');
  });

  it('refuses a slug the person already uses, on a new river and on an old one', () => {
    store.rivers.create(ada, draft('news'));
    const { id } = store.rivers.create(ada, draft('art'));
    expect(() => store.rivers.create(ada, draft('news'))).toThrow(ConflictError);
    expect(() => store.rivers.update(ada, id, draft('news'))).toThrow(ConflictError);
  });

  it('lets two people use one slug, and one river keep its own', () => {
    const { id } = store.rivers.create(ada, draft('news'));
    store.rivers.create(bob, draft('news', 'https://bob.example/list.opml'));
    store.rivers.update(ada, id, draft('news', 'https://ada.example/list.opml'));
    expect(store.rivers.findBySlug(ada, 'news')?.opmlUrl).toBe('https://ada.example/list.opml');
    expect(store.rivers.findBySlug(bob, 'news')?.opmlUrl).toBe('https://bob.example/list.opml');
  });

  it('names an OPML list once, for as long as anyone follows it', () => {
    const shared = 'https://shared.example/list.opml';
    const adas = store.rivers.create(ada, draft('one', shared));
    const bobs = store.rivers.create(bob, draft('two', shared));
    expect(store.rivers.opmlUrls()).toEqual([shared]);
    store.rivers.delete(ada, adas.id);
    expect(store.rivers.opmlUrls()).toEqual([shared]);
    store.rivers.delete(bob, bobs.id);
    expect(store.rivers.opmlUrls()).toEqual([]);
  });
});

describe('usernames', () => {
  it('stands for the owner with the account id until there is a username', () => {
    expect(store.usernames.publicNameOf(ada)).toBe('id-ada');
    store.usernames.recordUsername(ada, 'ada', 100);
    expect(store.usernames.publicNameOf(ada)).toBe('ada');
  });

  it('finds the owner by id, by any username they held, and in any case', () => {
    store.usernames.recordUsername(ada, 'ada', 100);
    store.usernames.recordUsername(ada, 'countess', 200);
    for (const name of ['id-ada', 'ada', 'ADA', 'countess']) {
      expect(store.usernames.ownerNamed(name)).toBe(ada);
    }
    expect(store.usernames.publicNameOf(ada)).toBe('countess');
  });

  it('goes back to an earlier username', () => {
    store.usernames.recordUsername(ada, 'ada', 100);
    store.usernames.recordUsername(ada, 'countess', 200);
    store.usernames.recordUsername(ada, 'ada', 300);
    expect(store.usernames.publicNameOf(ada)).toBe('ada');
  });

  it('gives a username to whoever is confirmed later as its holder', () => {
    store.usernames.recordUsername(ada, 'ada', 100);
    store.usernames.recordUsername(ada, 'countess', 200);
    store.usernames.recordUsername(bob, 'ada', 300);
    expect(store.usernames.ownerNamed('ada')).toBe(bob);
    expect(store.usernames.publicNameOf(ada)).toBe('countess');
  });

  it('does not let an old sign-in take back a username its holder gave up', () => {
    store.usernames.recordUsername(ada, 'ada', 100);
    store.usernames.recordUsername(bob, 'ada', 300);
    store.usernames.recordUsername(ada, 'ada', 100);
    expect(store.usernames.ownerNamed('ada')).toBe(bob);
    expect(store.usernames.publicNameOf(ada)).toBe('id-ada');
  });
});
