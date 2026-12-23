import type { RiverFeeds, RiverPostPage, SyncedPost } from '@wompland/domain';

import type { setup } from './http-app.ts';

type App = ReturnType<typeof setup>['app'];

/** A womp that copies the posts of a person's river, as docs/API.md tells it to. */
export class RiverReader {
  /** What it has, by RiverWomp's id for the post. */
  readonly posts = new Map<number, SyncedPost>();
  cursor: string | undefined;
  private readonly app: App;
  private readonly path: string;

  constructor(app: App, riverId: string) {
    this.app = app;
    this.path = `/api/rivers/${riverId}`;
  }

  get guids(): string[] {
    return [...this.posts.values()].map(({ guid }) => guid).sort();
  }

  ask(path: string): Promise<Response> {
    const authorization = 'Bearer riverwomp.rivers.read for id-ada';
    return Promise.resolve(this.app.request(this.path + path, { headers: { authorization } }));
  }

  async feeds(): Promise<RiverFeeds> {
    return (await (await this.ask('/feeds')).json()) as RiverFeeds;
  }

  async readPage(limit = 200): Promise<RiverPostPage> {
    const after = this.cursor === undefined ? '' : `&after=${this.cursor}`;
    const response = await this.ask(`/posts?limit=${limit}${after}`);
    if (response.status !== 200) throw new Error(`RiverWomp answered ${response.status}`);
    const page = (await response.json()) as RiverPostPage;
    if (page.more && page.cursor === this.cursor) throw new Error('This page comes again');
    for (const post of page.posts) this.posts.set(post.id, post);
    for (const id of page.removed) this.posts.delete(id);
    this.cursor = page.cursor;
    return page;
  }

  /** Reads to the end. Gives the guids that came, in their order. */
  async read(limit?: number): Promise<string[]> {
    const came: string[] = [];
    for (;;) {
      const page = await this.readPage(limit);
      came.push(...page.posts.map(({ guid }) => guid));
      if (!page.more) return came;
    }
  }
}
