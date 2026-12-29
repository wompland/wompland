import { posix } from 'node:path';

import { describeNetworkError, type OutboundFetch } from '@wompland/outbound';
import { log } from '@wompland/telemetry';

import { isSamePath, possiblePagePaths } from '../content/addresses.ts';
import type { Collections } from '../content/collections.ts';
import { BuildIsRunning, type ContentFiles } from '../content/content-files.ts';
import { textOf } from '../content/post-kinds.ts';
import { parseSettings } from '../content/site-settings.ts';
import type { Sites } from '../db/sites.ts';
import type { WebmentionCheck, WebmentionInbox } from '../db/webmentions.ts';
import type { FilePath } from '../file-path.ts';
import type { LiveSites } from '../live-sites.ts';
import type { Releases } from '../releases.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site, SiteName } from '../site.ts';
import { commentsFolder, type CommentFiles, type CommentPlace } from './comment-files.ts';
import { isFrom } from './blocks.ts';
import { readSource } from './source-page.ts';
import { versionOf, webmentionId, type Mention, type Webmention } from './webmention.ts';

const MAX_ADDRESS_LENGTH = 2000;
/** Anyone can send webmentions, and SiteWomp looks at those of a site one after the other. */
const MAX_CHECKS = 100;
/** Apart from the new ones, so that pages that nobody can read do not keep those away. */
const MAX_RETRIES = 100;
/** So that one sender does not take all of them. */
const MAX_CHECKS_OF_HOST = 10;
const MAX_WAITING = 500;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** How long it waits after each time that a source could not be read. Then it gives up. */
const RETRY_AFTER_MS = [5 * MINUTE_MS, HOUR_MS, 6 * HOUR_MS];

/** There are so many that no more can be taken now. */
export class TooManyWebmentions extends Error {}

/** It is not the time for a check, through no fault of its source. */
class NotNow extends Error {
  readonly ms: number;

  constructor(ms: number) {
    super();
    this.ms = ms;
  }
}

export interface WebmentionReceiverDeps {
  sites: Sites;
  live: LiveSites;
  releases: Releases;
  files: ContentFiles;
  collections: Collections;
  comments: CommentFiles;
  inbox: WebmentionInbox;
  fetchPage: OutboundFetch;
}

/** Takes webmentions, and looks in the background whether they are true. */
export class WebmentionReceiver {
  readonly #deps: WebmentionReceiverDeps;
  readonly #busy = new Set<SiteName>();

  constructor(deps: WebmentionReceiverDeps) {
    this.#deps = deps;
  }

  /** Throws a SiteProblem for what cannot be a webmention. It asks no other server, because the sender waits. */
  receive(site: SiteName, source: string, target: string): void {
    const { live, inbox } = this.#deps;
    const [from, to] = [webAddress(source), webAddress(target)];
    if (from === undefined || to === undefined) {
      throw new SiteProblem('Send the full addresses of two pages as source and target.');
    }
    const pageAt = live.pageFinder(site);
    if (pageAt(to) === undefined) throw new SiteProblem('This site has no page at the target.');
    if (live.hostsOf(site).has(new URL(from).host)) {
      throw new SiteProblem('The source is on this site itself.');
    }
    // The sender hears the same as everyone. Whoever knows about a block looks for a way around it.
    if (isFrom(from, inbox.blockedDomains(site))) return;
    const others = inbox.newSources(site).filter((address) => address !== from);
    const { host } = new URL(from);
    if (
      others.length >= MAX_CHECKS ||
      others.filter((address) => new URL(address).host === host).length >= MAX_CHECKS_OF_HOST ||
      inbox.count(site, 'waiting') >= MAX_WAITING
    ) {
      throw new TooManyWebmentions();
    }
    inbox.addCheck(site, from, to);
    void this.checkDue();
  }

  /** Looks at what is due. Each site has a line of its own, so that a flood at one does not hold up the others. */
  async checkDue(): Promise<void> {
    const sites = this.#deps.inbox.sitesWithChecksDue();
    await Promise.all(sites.map((site) => this.#checkSite(site)));
  }

  async #checkSite(site: SiteName): Promise<void> {
    if (this.#busy.has(site)) return;
    this.#busy.add(site);
    try {
      for (;;) {
        const check = this.#deps.inbox.nextCheck(site);
        if (check === undefined) return;
        await this.#tryCheck(check);
      }
    } catch (error) {
      log.error(`The webmentions of ${site} could not be checked`, error);
    } finally {
      this.#busy.delete(site);
    }
  }

  async #tryCheck(check: WebmentionCheck): Promise<void> {
    const { inbox } = this.#deps;
    try {
      await this.#check(check);
      inbox.endCheck(check);
    } catch (error) {
      if (error instanceof NotNow) return inbox.delayCheck(check, error.ms, check.tries);
      if (error instanceof BuildIsRunning) return inbox.delayCheck(check, MINUTE_MS, check.tries);
      const { site, source, tries } = check;
      log.info(
        `A webmention of ${source} to ${site} was not checked: ${describeNetworkError(error)}`,
      );
      const wait = RETRY_AFTER_MS[tries];
      const isFull = tries === 0 && inbox.countRetries(site) >= MAX_RETRIES;
      if (wait === undefined || isFull) inbox.endCheck(check);
      else inbox.delayCheck(check, wait, tries + 1);
    }
  }

  async #check({ site: name, source, target }: WebmentionCheck): Promise<void> {
    const { sites, live, inbox, fetchPage } = this.#deps;
    const site = sites.get(name);
    const pageAt = live.pageFinder(name);
    const path = pageAt(target);
    if (site === undefined || path === undefined) return;
    const mention = await readSource(fetchPage, source, (link) => pageAt(link) === path);
    const page = await this.#commentedPage(site, path);
    // Such as a list of posts, which shows no webmentions.
    if (page === undefined) return;
    if (mention === undefined) return this.#withdraw(page, source);
    if (isFrom(source, inbox.blockedDomains(name))) return;
    await this.#keep(page, source, mention);
  }

  /** Puts it before a person, unless the site shows the same already. */
  async #keep({ permalink, ...place }: CommentedPage, source: string, mention: Mention) {
    const { inbox, comments } = this.#deps;
    const { name } = place.site;
    const { published, ...said } = mention;
    const id = webmentionId(source, permalink);
    const submitted = published || new Date().toISOString();
    const webmention: Webmention = { id, source, permalink, ...said, submitted };
    const shown = await comments.find(place, permalink, id);
    if (shown !== undefined && versionOf(shown) === versionOf(webmention)) {
      return inbox.removeWaiting(name, id);
    }
    // The person can have stopped while the page was read.
    if (inbox.isOpen(name)) inbox.addWaiting(name, webmention);
  }

  /** Its page is gone or has no link to the site any more. By that its author takes it back. */
  async #withdraw({ permalink, ...place }: CommentedPage, source: string): Promise<void> {
    const { inbox, comments, releases } = this.#deps;
    const { site } = place;
    const id = webmentionId(source, permalink);
    inbox.removeWaiting(site.name, id);
    if ((await comments.find(place, permalink, id)) === undefined) return;
    // Whoever went back to an earlier release keeps it until they save again.
    if (await releases.wentBack(site)) throw new NotNow(HOUR_MS);
    await comments.remove(place, permalink, id, 'SiteWomp');
  }

  /** The post, page or wiki page at a path of the site. Undefined when none of them is there. */
  async #commentedPage(site: Site, path: string): Promise<CommentedPage | undefined> {
    const { files, collections } = this.#deps;
    const config = await collections.configOf(site);
    if (config?.settings === undefined) return undefined;
    const settings = parseSettings((await files.read(site, config.settings as FilePath))?.text);
    const pageAtFront = path === '/' ? textOf(settings.homepage).trim() : '';
    for (const collection of Object.values(config.collections)) {
      const found = await collections.list(site, collection, (entry) => {
        const paths = possiblePagePaths(collection, entry, settings.wikiBase);
        // Its comments stay under its own address.
        const isAtFront = collection.type === 'pages' && pageAtFront !== '';
        return paths.find((one) =>
          isAtFront ? posix.parse(one).name === pageAtFront : isSamePath(one, path),
        );
      });
      const permalink = found.find((one) => one !== undefined);
      if (permalink === undefined) continue;
      return { site, folder: commentsFolder(config.settings), permalink };
    }
    return undefined;
  }
}

interface CommentedPage extends CommentPlace {
  permalink: string;
}

function webAddress(text: string): string | undefined {
  const url = URL.parse(text.trim());
  if (url === null || !/^https?:$/.test(url.protocol) || url.href.length > MAX_ADDRESS_LENGTH) {
    return undefined;
  }
  url.hash = '';
  // `a.example.` is the same host as `a.example`, also for whoever blocked that.
  url.hostname = url.hostname.replace(/\.+$/, '');
  return url.href;
}
