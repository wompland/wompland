import type { FetchWithToken } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';

import { cut } from '../content/cut.ts';
import { oneLine } from '../content/one-line.ts';
import type { Sites } from '../db/sites.ts';
import type { WebmentionNews } from '../db/webmention-news.ts';
import type { LiveSites } from '../live-sites.ts';
import type { Site } from '../site.ts';
import { webmentionsPath } from '../ui/admin.ts';
import { domainOf } from './blocks.ts';
import { KIND_VERBS, type Webmention } from './webmention.ts';

/** The template in AuthWomp's admin. The deploy README has its text. */
const TEMPLATE = 'sitewomp-webmentions';
/** The rest is on the page that the email leads to. AuthWomp takes up to 10 000 characters. */
const MAX_LISTED = 5;
const MAX_EXCERPT_LENGTH = 300;
const TIMEOUT_MS = 20_000;

const NOT_SENT = 'AuthWomp did not send the last email. SiteWomp tries again within an hour.';
const NO_ADDRESS =
  'The last email was not sent, because your AuthWomp account has no email address that is verified.';

export interface OwnerMailDeps {
  sites: Sites;
  live: LiveSites;
  news: WebmentionNews;
  /** Calls AuthWomp as SiteWomp itself. */
  askAuthWomp: FetchWithToken;
  appUrl: string;
}

/** Tells the owners of sites by email what waits for them. AuthWomp knows their addresses, and SiteWomp does not. */
export class OwnerMail {
  readonly #deps: OwnerMailDeps;

  constructor(deps: OwnerMailDeps) {
    this.#deps = deps;
  }

  async sendDue(): Promise<void> {
    const { sites, news } = this.#deps;
    for (const name of news.sitesDue()) {
      const site = sites.get(name);
      if (site !== undefined) await this.#tell(site);
    }
  }

  async #tell(site: Site): Promise<void> {
    const { news } = this.#deps;
    const { name } = site;
    const webmentions = news.take(name);
    if (webmentions.length === 0) return;
    try {
      const response = await this.#send(site, webmentions);
      const answer = await response.text();
      if (response.ok) news.markTold(name, webmentions);
      // Such as when another site of the same person had news in this minute.
      if (response.status === 429) news.pause(name, waitIn(response));
      if (response.ok || response.status === 429) return news.setProblem(name, null);
      log.warn(`No email about ${name}: AuthWomp says ${response.status} ${answer}`);
      news.setProblem(name, response.status === 422 ? NO_ADDRESS : NOT_SENT);
    } catch (error) {
      log.warn(`No email about ${name}: ${String(error)}`);
      news.setProblem(name, NOT_SENT);
    }
  }

  #send({ name, owner }: Site, webmentions: Webmention[]): Promise<Response> {
    const { live, appUrl, askAuthWomp } = this.#deps;
    const fields = {
      site: new URL(live.addressOf(name)).host,
      summary: summaryOf(webmentions),
      webmentions: listOf(webmentions),
      page: appUrl + webmentionsPath(name),
    };
    return askAuthWomp(`/people/${encodeURIComponent(owner)}/email/${TEMPLATE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fields),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
}

function waitIn(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return (seconds || 60) * 1000;
}

/** For the subject, where nothing that a stranger can choose freely belongs. */
function summaryOf(webmentions: Webmention[]): string {
  const [first] = webmentions;
  if (first === undefined || webmentions.length > 1) return `${webmentions.length} new webmentions`;
  return `${domainOf(first.source)} ${KIND_VERBS[first.kind]} ${first.permalink}`;
}

function listOf(webmentions: Webmention[]): string {
  const listed = webmentions.slice(0, MAX_LISTED).map(paragraphOf);
  const others = webmentions.length - listed.length;
  return [...listed, ...(others > 0 ? [`And ${others} more.`] : [])].join('\n\n');
}

function paragraphOf({ source, permalink, kind, author, text }: Webmention): string {
  const said = `${domainOf(source)}: ${quoted(author.name)} ${KIND_VERBS[kind]} ${permalink}`;
  return text === '' ? said : `${said}\n${quoted(text)}`;
}

/** Characters that change the direction of the text around them. */
const DIRECTION_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/** What a stranger wrote, which stays in its quotes and in one line, so that it cannot pass for another part of the email. */
function quoted(text: string): string {
  const plain = oneLine(text).replace(DIRECTION_MARKS, '').replace(/[“”]/g, '"');
  return `“${cut(plain, MAX_EXCERPT_LENGTH)}”`;
}
