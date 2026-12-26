import { z } from 'zod';

const READING_LIST = 'user/-/state/com.google/reading-list';
const READ = 'user/-/state/com.google/read';
const STARRED = 'user/-/state/com.google/starred';
const LABEL = 'user/-/label/';
const POSTS_PER_CALL = 150;
const CHANGES_PER_CALL = 1000;

const tagsSchema = z.object({ tags: z.array(z.object({ id: z.string() })) });
const subscriptionsSchema = z.object({
  subscriptions: z.array(
    z.object({
      id: z.string(),
      title: z.string().optional(),
      categories: z.array(z.object({ id: z.string(), label: z.string() })),
      url: z.string().optional(),
      htmlUrl: z.string().optional(),
    }),
  ),
});
const idsSchema = z.object({
  itemRefs: z.array(z.object({ id: z.string().regex(/^\d+$/) })),
  continuation: z.string().min(1).optional(),
});
const entrySchema = z.object({
  id: z.string().regex(/^tag:google\.com,2005:reader\/item\/[\da-f]{16}$/),
  title: z.string().optional(),
  author: z.string().optional(),
  published: z.number(),
  crawlTimeMsec: z.string(),
  timestampUsec: z.string(),
  summary: z.object({ content: z.string() }),
  alternate: z.array(z.object({ href: z.string() })),
  enclosure: z.array(z.object({ href: z.string(), type: z.string().optional() })).optional(),
  categories: z.array(z.string()),
  origin: z.object({ streamId: z.string(), title: z.string() }),
});
const contentsSchema = z.object({
  id: z.string(),
  updated: z.int(),
  items: z.array(entrySchema),
});
const quickAddSchema = z.object({ numResults: z.int(), streamId: z.string().optional() });

export type Entry = z.infer<typeof entrySchema>;

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, body: string) {
    super(`HTTP ${status}: ${body}`);
    this.status = status;
  }
}

/** Sends a request to a path after the server address that a person types into the app. */
export type Send = (path: string, init: RequestInit) => Promise<Response>;

interface Status {
  isRead: boolean;
  isStarred: boolean;
}

/**
 * What NetNewsWire does with a FreshRSS account: the same calls in the same order, with its
 * encodings, and as strict about the answers. Written from its source (7.5b3, commit 2847139a), and
 * shorter than the app: it keeps feeds with their folders as the server lists them.
 */
export class NetNewsWire {
  /** The names of each feed's folders, by the feed's id. */
  feeds = new Map<string, { title: string; url: string; folders: string[] }>();
  folders: string[] = [];
  readonly statuses = new Map<string, Status>();
  readonly articles = new Map<string, Entry>();
  readonly #send: Send;
  readonly #password: string;
  #auth = '';
  #editToken: string | undefined;
  #lastFetch: Date | undefined;

  constructor(send: Send, password: string) {
    this.#send = send;
    this.#password = password;
  }

  async signIn(username = 'ada'): Promise<void> {
    const body = `Email=${encodeURIComponent(username)}&Passwd=${encodeURIComponent(this.#password)}`;
    const { text } = await this.#request('/accounts/ClientLogin', body);
    const lines = text.split('\n').map((line) => line.split('=').filter(Boolean));
    const auth = lines.find((parts) => parts.length === 2 && parts[0] === 'Auth')?.[1];
    if (auth === undefined) throw new Error('Missing access token');
    this.#auth = auth;
  }

  async refresh(): Promise<void> {
    await this.readFolders();
    await this.readFeeds();
    await this.#download(await this.ids('all'));
  }

  async readFolders(): Promise<void> {
    const { tags } = tagsSchema.parse(await this.#json('/reader/api/0/tag/list?output=json'));
    this.folders = tags.filter(({ id }) => id.startsWith(LABEL)).map(({ id }) => id.slice(13));
  }

  async readFeeds(): Promise<void> {
    const answer = await this.#json('/reader/api/0/subscription/list?output=json');
    this.feeds = new Map(
      subscriptionsSchema
        .parse(answer)
        .subscriptions.map(({ id, title = '', url = '', categories }) => [
          id,
          { title, url, folders: categories.map(({ label }) => label) },
        ]),
    );
  }

  /** A post that leaves the unread or the starred list changes here too. */
  async refreshStatuses(): Promise<void> {
    const unread = new Set(await this.ids('unread'));
    const starred = new Set(await this.ids('starred'));
    for (const id of [...unread, ...starred]) this.#know(id);
    for (const [id, status] of this.statuses) {
      status.isRead = !unread.has(id);
      status.isStarred = starred.has(id);
    }
  }

  async ids(kind: 'all' | 'unread' | 'starred' | { feed: string }): Promise<string[]> {
    const start = this.#lastFetch ?? new Date(Date.now() - 90 * 86_400_000);
    const since = `ot=${Math.floor(start.getTime() / 1000)}`;
    const query = {
      all: `${since}&s=${READING_LIST}`,
      unread: `s=${READING_LIST}&xt=${READ}`,
      starred: `s=${STARRED}`,
    };
    const about = typeof kind === 'string' ? query[kind] : `${since}&s=${kind.feed}`;
    const path = `/reader/api/0/stream/items/ids?n=1000&output=json&${about}`;
    const ids: string[] = [];
    let next = '';
    for (let page = 0; page < 100; page++) {
      const { text, response } = await this.#request(path + next);
      const { itemRefs, continuation } = idsSchema.parse(JSON.parse(text));
      if (page === 0 && kind === 'all') this.#lastFetch = new Date(response.headers.get('date')!);
      ids.push(...itemRefs.map(({ id }) => id));
      if (continuation === undefined) return ids;
      next = `&c=${continuation}`;
    }
    throw new Error('The list of ids does not end');
  }

  async contents(ids: string[]): Promise<Entry[]> {
    const form = `output=json&${idsForm(ids)}`;
    const text = await this.#write('/reader/api/0/stream/items/contents', form);
    return contentsSchema.parse(JSON.parse(text)).items;
  }

  async mark(ids: string[], state: 'read' | 'starred', isOn: boolean): Promise<void> {
    const change = `${isOn ? 'a' : 'r'}=${state === 'read' ? READ : STARRED}`;
    for (const chunk of inChunks(ids, CHANGES_PER_CALL)) {
      await this.#write('/reader/api/0/edit-tag', `${idsForm(chunk)}&${change}`);
    }
  }

  /**
   * The feed has to be in the list at once. Then it goes into its folder, and the app asks for its
   * posts. It does that once: posts that are not there yet wait for the next refresh.
   */
  async addFeed(url: string, folder: string): Promise<string> {
    const text = await this.#write('/reader/api/0/subscription/quickadd', `quickadd=${typed(url)}`);
    const { numResults, streamId } = quickAddSchema.parse(JSON.parse(text));
    await this.readFeeds();
    if (numResults === 0 || streamId === undefined || !this.feeds.has(streamId)) {
      throw new Error('The feed couldn’t be found and can’t be added.');
    }
    await this.editFeed(streamId, `a=${LABEL}${typed(folder)}`);
    await this.#download(await this.ids({ feed: streamId }));
    return streamId;
  }

  moveFeed(feed: string, from: string, to: string): Promise<void> {
    return this.editFeed(feed, `r=${LABEL}${typed(from)}&a=${LABEL}${typed(to)}`);
  }

  renameFeed(feed: string, title: string): Promise<void> {
    return this.editFeed(feed, `t=${typed(title)}`);
  }

  /** The app shows no error of this call. */
  async editFeed(feed: string, change: string): Promise<void> {
    await this.#write('/reader/api/0/subscription/edit', `s=${feed}&ac=edit&${change}`);
  }

  async removeFeed(feed: string): Promise<void> {
    await this.#write('/reader/api/0/subscription/edit', `s=${feed}&ac=unsubscribe`);
  }

  async renameFolder(name: string, newName: string): Promise<void> {
    const form = `s=${LABEL}${typed(name)}&dest=${LABEL}${typed(newName)}`;
    await this.#write('/reader/api/0/rename-tag', form);
  }

  /** Removes the feeds that are only in this folder. The app sends the name as it is. */
  async removeFolder(name: string): Promise<void> {
    for (const [id, { folders }] of this.feeds) {
      if (!folders.includes(name)) continue;
      if (folders.length === 1) await this.removeFeed(id);
      else await this.editFeed(id, `r=${LABEL}${typed(name)}`);
    }
    await this.#write('/reader/api/0/disable-tag', `s=${LABEL}${name}`);
  }

  async importOpml(opml: string): Promise<void> {
    await this.#request('/reader/api/0/subscription/import', opml, 'text/xml');
  }

  /** The app's id of the post with this title. */
  idOf(title: string): string {
    const found = [...this.articles].find(([, entry]) => entry.title === title);
    if (found === undefined) throw new Error(`The app has no post “${title}”`);
    return found[0];
  }

  /** The titles of the posts that the app has in a state, in order. */
  titles(state: keyof Status, isOn: boolean): string[] {
    return [...this.statuses]
      .filter(([, status]) => status[state] === isOn)
      .map(([id]) => this.articles.get(id)?.title ?? id)
      .sort();
  }

  /** Gets the state of every post, and the posts that the app does not have. */
  async #download(ids: string[]): Promise<void> {
    for (const id of ids) this.#know(id);
    await this.refreshStatuses();
    const missing = [...this.statuses.keys()].filter((id) => !this.articles.has(id));
    for (const chunk of inChunks(missing, POSTS_PER_CALL)) {
      for (const entry of await this.contents(chunk)) this.articles.set(shortId(entry.id), entry);
    }
  }

  #know(id: string): void {
    if (!this.statuses.has(id)) this.statuses.set(id, { isRead: true, isStarred: false });
  }

  async #json(path: string): Promise<unknown> {
    return JSON.parse((await this.#request(path)).text);
  }

  /** Every change has the edit token, and so has asking for contents. */
  async #write(path: string, form: string): Promise<string> {
    this.#editToken ??= (await this.#request('/reader/api/0/token')).text;
    return (await this.#request(path, `T=${this.#editToken}&${form}`)).text;
  }

  async #request(path: string, body?: string, type = 'application/x-www-form-urlencoded') {
    const response = await this.#send(path, {
      headers: {
        ...(this.#auth !== '' && { authorization: `GoogleLogin auth=${this.#auth}` }),
        ...(body !== undefined && { 'content-type': type }),
      },
      ...(body !== undefined && { method: 'POST', body }),
    });
    const text = await response.text();
    if (response.status !== 200) throw new HttpError(response.status, text);
    return { response, text };
  }
}

/** The long form of ids, as a form repeats them. */
const idsForm = (ids: string[]) =>
  ids
    .map((id) => `i=tag:google.com,2005:reader/item/${BigInt(id).toString(16).padStart(16, '0')}`)
    .join('&');

const shortId = (longId: string) => String(BigInt(`0x${longId.split('/').at(-1)}`));

/** How the app puts what a person typed in a form. */
const typed = (text: string) =>
  encodeURIComponent(text).replace(/%(3A|3B|3D|24|2C|5B|5D)/g, (one) => decodeURIComponent(one));

function inChunks<T>(all: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(all.length / size) }, (_, index) =>
    all.slice(index * size, (index + 1) * size),
  );
}
