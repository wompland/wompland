import type { PostSelection } from '../src/posts.ts';
import { Store } from '../src/db/store.ts';
import { OpmlLists } from '../src/opml-lists.ts';
import { CONNECTION_SCOPES } from '../src/permissions.ts';
import { personId } from '../src/person.ts';
import { Rivers } from '../src/rivers.ts';
import { subscriptionsOf } from '../src/subscriptions.ts';
import { Syncs } from '../src/syncs.ts';
import { FakeRiverWomp } from './fake-river-womp.ts';
import { FakeOpmlWomp, listFeed, type StoredList } from './support.ts';

export const ADA = personId('ada');
const PUBLIC = { private: false, sharedWith: [] };
export const EVERYTHING = { kind: 'everything' } as const;

/** Ada's reader on a clock that a test moves, with an OpmlWomp and a RiverWomp of its own. */
export class Lab {
  now = new Date('2026-12-01T12:00:00Z');
  readonly opmlWomp = new FakeOpmlWomp();
  readonly riverWomp = new FakeRiverWomp(() => this.now);
  readonly list: Required<StoredList>;
  store: Store;
  syncs: Syncs;
  readonly #path: string;

  constructor(path = ':memory:') {
    this.#path = path;
    this.list = { id: 'list', title: 'Blogs', updatedAt: '', folders: [], feeds: [], ...PUBLIC };
    this.changeList({});
    this.opmlWomp.lists.ada = [this.list];
    this.store = new Store(path);
    this.syncs = this.#newSyncs();
    this.connect();
    this.store.setups.linkList(ADA, 'list');
    this.followLongAgo('river');
  }

  /** Has the river with this id read the list, for so long that its first posts came long ago. */
  followLongAgo(id: string): void {
    this.store.setups.keepRiver(ADA, { id, isOurs: true }, new Date(0));
  }

  connect(): void {
    this.store.setups.keepConnection(ADA, {
      refreshToken: 'connection of ada',
      scopes: CONNECTION_SCOPES,
      connectedAt: this.now,
    });
  }

  changeList(change: Partial<Pick<StoredList, 'folders' | 'feeds'>>): void {
    Object.assign(this.list, change, { updatedAt: this.now.toISOString() });
  }

  /** Adds a feed to the list, which RiverWomp reads at once. */
  addFeed(url: string, folderId: string | null = null) {
    this.changeList({ feeds: [...this.list.feeds, listFeed(url, folderId)] });
    return this.riverWomp.addFeed(url);
  }

  pass({ days = 0, minutes = 0 }: { days?: number; minutes?: number }): void {
    this.now = new Date(this.now.getTime() + (days * 24 * 60 + minutes) * 60_000);
  }

  sync(): Promise<void> {
    return this.syncs.sync(ADA);
  }

  /** ReaderWomp is gone in the middle of whatever it does, and starts again on the same file. */
  crash(): void {
    this.syncs.stop();
    this.store = new Store(this.#path);
    this.syncs = this.#newSyncs();
  }

  posts(view: PostSelection['view'], scope: PostSelection['scope'] = EVERYTHING) {
    return this.store.posts.page(ADA, { view, scope, order: 'newest', limit: 1_000_000 }).posts;
  }

  /** The guids of posts, the newest first. */
  guids(view: PostSelection['view'], scope?: PostSelection['scope']): string[] {
    return this.posts(view, scope).map(({ link }) => guidOf(link));
  }

  idOf(guid: string): number {
    const { posts } = this.store;
    const ids = [...posts.ids(ADA, { view: 'all', scope: EVERYTHING }), ...this.#starred()];
    const post = posts.byIds(ADA, ids).find(({ link }) => guidOf(link) === guid);
    if (post === undefined) throw new Error(`There is no post ${guid}`);
    return post.id;
  }

  read(...guids: string[]): void {
    const ids = guids.map((guid) => this.idOf(guid));
    this.store.posts.setRead(ADA, ids, true, this.now);
  }

  star(guid: string, isStarred = true): void {
    this.store.posts.setStarred(ADA, [this.idOf(guid)], isStarred, this.now);
  }

  subscriptions() {
    return subscriptionsOf(this.store, ADA);
  }

  state() {
    return this.store.syncs.state(ADA);
  }

  #starred(): number[] {
    return this.store.posts.ids(ADA, { view: 'starred', scope: EVERYTHING });
  }

  #newSyncs(): Syncs {
    return new Syncs({
      store: this.store,
      opmlLists: new OpmlLists(this.opmlWomp),
      rivers: new Rivers(this.riverWomp),
      clock: () => this.now,
    });
  }
}

export const guidOf = (link: string | null) => (link ?? '').replace('https://post.example/', '');
