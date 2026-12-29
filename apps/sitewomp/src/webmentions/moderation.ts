import type { ContentFiles } from '../content/content-files.ts';
import { parseSettings, settingAt, withSetting } from '../content/site-settings.ts';
import type { WebmentionInbox } from '../db/webmentions.ts';
import type { FilePath } from '../file-path.ts';
import type { LiveSites } from '../live-sites.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site } from '../site.ts';
import { domainOf, isFrom } from './blocks.ts';
import type { CommentFiles, CommentPlace } from './comment-files.ts';
import { versionOf } from './webmention.ts';

/** On each address of a site. */
export const WEBMENTION_PATH = '/webmention';
/** By which the pages of 11ty-mdweb say where the site takes them. */
export const ENDPOINT_SETTING = 'indieweb.webmention';

export interface ModerationDeps {
  live: LiveSites;
  files: ContentFiles;
  comments: CommentFiles;
  inbox: WebmentionInbox;
}

/** What a person decides about the webmentions of their site. */
export class Moderation {
  readonly #deps: ModerationDeps;

  constructor(deps: ModerationDeps) {
    this.#deps = deps;
  }

  /** What the pages of the site should name as the address for webmentions. */
  endpointOf({ name }: Site): string {
    return new URL(WEBMENTION_PATH, this.#deps.live.addressOf(name)).href;
  }

  /** Takes webmentions from now on, and lets the pages of the site say where. */
  async start(site: Site, settings: string, author: string): Promise<void> {
    const endpoint = this.endpointOf(site);
    await this.#saveEndpoint(site, settings, () => endpoint, author);
    this.#deps.inbox.open(site.name, endpoint);
  }

  async stop(site: Site, settings: string, author: string): Promise<void> {
    const ours = this.#deps.inbox.endpointOf(site.name);
    // The person can have chosen another receiver since.
    const without = (endpoint: unknown) => (endpoint === ours ? '' : endpoint);
    await this.#saveEndpoint(site, settings, without, author);
    this.#deps.inbox.close(site.name);
  }

  /** `seen` is the version that the person read, because its page can say something else by now. */
  async approve(place: CommentPlace, id: string, seen: string, author: string): Promise<void> {
    const { inbox, comments } = this.#deps;
    const { name } = place.site;
    const webmention = inbox.get(name, id);
    // Such as after a second tap on the button.
    if (webmention === undefined) return;
    if (versionOf(webmention) !== seen) {
      throw new SiteProblem('It was not approved, because it changed after you read it.');
    }
    await comments.put(place, webmention, author);
    const now = inbox.get(name, id);
    if (now !== undefined && versionOf(now) === seen) inbox.remove(name, id);
  }

  /** An earlier version that the person approved stays on the site. */
  reject(site: Site, id: string): void {
    const webmention = this.#deps.inbox.get(site.name, id);
    if (webmention !== undefined) this.#deps.inbox.addRejected(site.name, webmention);
  }

  /** Takes it off the site, also when its page sends it again. */
  async takeDown(place: CommentPlace, permalink: string, id: string, author: string) {
    const { inbox, comments } = this.#deps;
    const webmention = await comments.find(place, permalink, id);
    if (webmention === undefined) return;
    inbox.addRejected(place.site.name, webmention);
    await comments.remove(place, permalink, id, author);
  }

  /** Takes nothing more from the domain of a webmention, and forgets what waits from there. */
  block({ name }: Site, id: string): void {
    const { inbox } = this.#deps;
    const webmention = inbox.get(name, id);
    if (webmention === undefined) return;
    const domain = domainOf(webmention.source);
    inbox.block(name, domain);
    for (const { id, source } of inbox.list(name, 'waiting')) {
      if (isFrom(source, [domain])) inbox.remove(name, id);
    }
  }

  async #saveEndpoint(
    site: Site,
    settings: string,
    change: (endpoint: unknown) => unknown,
    author: string,
  ): Promise<void> {
    const path = settings as FilePath;
    const file = await this.#deps.files.read(site, path);
    const before = parseSettings(file?.text);
    const after = withSetting(
      before,
      ENDPOINT_SETTING,
      change(settingAt(before, ENDPOINT_SETTING)),
    );
    if (after === before) return;
    const content = `${JSON.stringify(after, null, 2)}\n`;
    const writes = [{ path, content, version: file?.version }];
    await this.#deps.files.save(site, { writes, deletions: [] }, author);
  }
}
