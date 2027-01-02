import { notice } from '@wompland/pages';
import { html } from 'hono/html';

import { instantIn } from '../content/fields.ts';
import type { MailState } from '../db/webmention-news.ts';
import { domainOf } from '../webmentions/blocks.ts';
import {
  KIND_VERBS,
  versionOf,
  type Webmention,
  type WebmentionKind,
} from '../webmentions/webmention.ts';
import { heading, siteLayout, webmentionsPath, type ShownSite } from './admin.ts';
import { disclosure } from './disclosure.ts';
import { shortDate } from './entry-summary.ts';
import { icon, type IconName } from './icons.ts';
import type { Html } from './layout.ts';

export const WEBMENTION_VIEWS = ['waiting', 'shown', 'rejected'] as const;
export type WebmentionView = (typeof WEBMENTION_VIEWS)[number];
const VIEWS: Record<WebmentionView, { label: string; empty: string }> = {
  waiting: { label: 'Waiting', empty: 'Nothing waits for you.' },
  shown: { label: 'On the site', empty: 'No page shows a webmention yet.' },
  rejected: { label: 'Rejected', empty: 'You rejected none.' },
};
const ICONS: Record<WebmentionKind, IconName> = {
  reply: 'reply',
  like: 'like',
  repost: 'repost',
  mention: 'bookmark',
};

export interface ShownWebmentions {
  view: WebmentionView;
  lists: Record<WebmentionView, Webmention[]>;
  problems: string[];
  timeZone: string;
  /** Whether the site takes new ones. */
  isOpen: boolean;
  /** Where the site takes them. */
  endpoint: string;
  /** What the settings of the site say about that. */
  namedEndpoint: unknown;
  blockedDomains: string[];
  /** Undefined when the sign-in is not with AuthWomp, which sends the emails. */
  mail: MailState | undefined;
}

export function webmentionsPage(shown: ShownSite, props: ShownWebmentions): Html {
  const { view, lists, problems, isOpen } = props;
  const isUsed = isOpen || WEBMENTION_VIEWS.some((one) => lists[one].length > 0);
  const list = lists[view];
  return siteLayout(
    { shown, place: 'webmentions', title: 'Webmentions' },
    html`${heading('Webmentions')} ${problems.map((problem) => notice(problem))}
    ${isOpen ? misnamed(shown, props) : offer(shown)}
    ${
      isUsed
        ? html`${tabs(shown, props)}
            ${list.length === 0 ? html`<p class="py-6 text-(--muted)">${VIEWS[view].empty}</p>` : ''}
            <ul>
              ${list.map((one) => row(shown, props, one))}
            </ul>`
        : ''
    }
    ${isOpen && props.mail ? emails(shown, props.mail) : ''}
    ${isOpen ? receiving(shown, props) : ''}`,
  );
}

function offer(shown: ShownSite): Html {
  return html`<section class="mb-8">
    <p class="mb-4 max-w-prose">
      When someone writes about one of your pages on their own site, their site can tell yours. You
      read each of these webmentions here first. The ones that you approve show under the page.
    </p>
    ${button(shown, 'start', 'Take webmentions', 'btn-primary')}
  </section>`;
}

/** Such as after the site got another main address. */
function misnamed(shown: ShownSite, { endpoint, namedEndpoint }: ShownWebmentions): Html | string {
  if (namedEndpoint === endpoint) return '';
  return notice(
    html`<p class="mb-3">
        The settings of the site name another address for webmentions than ${endpoint}. Other sites
        send them there.
      </p>
      ${button(shown, 'start', 'Use this address', 'btn-sm btn-outline')}`,
  );
}

function tabs(shown: ShownSite, { view, lists }: ShownWebmentions): Html {
  const path = webmentionsPath(shown.site.name);
  return html`<nav class="tabs tabs-border mb-4 flex-nowrap overflow-x-auto" aria-label="Status">
    ${WEBMENTION_VIEWS.map((one) => {
      const isHere = one === view;
      return html`<a
        class="tab ${isHere ? 'tab-active font-bold' : ''} gap-2 whitespace-nowrap"
        href="${path}${one === 'waiting' ? '' : `?view=${one}`}"
        ${isHere ? html`aria-current="page"` : ''}
        >${VIEWS[one].label} <span class="tabular-nums">${lists[one].length}</span></a
      >`;
    })}
  </nav>`;
}

function row(shown: ShownSite, props: ShownWebmentions, webmention: Webmention): Html {
  const { id, source, permalink, kind, author, text, submitted } = webmention;
  const { view, lists, timeZone } = props;
  const at = instantIn(submitted);
  const isChange = view === 'waiting' && lists.shown.some((one) => one.id === id);
  const lines = text.split('\n').map((line) => html`${line}<br />`);
  return html`<li class="border-base-300 flex items-start gap-4 border-b-2 py-4">
    <span class="mt-1 text-(--muted)">${icon(ICONS[kind])}</span>
    <div class="min-w-0 flex-1">
      <p>
        ${author.url === '' ? html`<b>${author.name}</b>` : outside(author.url, author.name, 'link-primary font-bold')}
        ${KIND_VERBS[kind]}
        <a class="link" href="${URL.parse(permalink, shown.address)?.href ?? shown.address}"
          >${permalink}</a
        >
      </p>
      ${text === '' ? '' : html`<p class="mt-2 max-w-prose">${lines}</p>`}
      <p class="text-small mt-2 text-(--muted)">
        ${at && shortDate(at, timeZone)} on ${outside(source, source, 'break-all')}
      </p>
      ${
        isChange
          ? html`<p class="text-small mt-2">
              The site shows an earlier version of this. It stays until you approve this one.
            </p>`
          : ''
      }
      <div class="mt-2 flex flex-wrap justify-end gap-x-5">${actions(shown, view, webmention)}</div>
    </div>
  </li>`;
}

function actions(shown: ShownSite, view: WebmentionView, webmention: Webmention): Html {
  const { id, permalink, source } = webmention;
  const does = (action: string, label: string, sent = {}) =>
    rowAction(shown, `${id}/${action}?view=${view}`, label, sent);
  if (view === 'shown') return does('take-down', 'Take off the site', { permalink });
  const approve = does('approve', 'Approve', { version: versionOf(webmention) });
  if (view === 'rejected') return approve;
  return html`${approve} ${does('reject', 'Reject')} ${does('block', `Block ${domainOf(source)}`)}`;
}

function emails(shown: ShownSite, { isOn, problem }: MailState): Html {
  if (!isOn) {
    return html`<section class="mt-10">
      <p class="mb-3 max-w-prose">
        SiteWomp can email you when a webmention waits for you, at most once an hour.
      </p>
      ${button(shown, 'mail-on', 'Email me', 'btn-sm btn-outline')}
    </section>`;
  }
  return html`<section class="mt-10">
    ${problem === undefined ? '' : notice(problem)}
    <p class="mb-3 max-w-prose">
      SiteWomp emails you when a webmention waits for you, at most once an hour.
    </p>
    ${button(shown, 'mail-off', 'Stop the emails', 'btn-sm btn-outline')}
  </section>`;
}

function receiving(shown: ShownSite, { endpoint, blockedDomains }: ShownWebmentions): Html {
  return disclosure(
    { title: 'Address and blocked sites', isQuiet: true, style: 'mt-10' },
    html`<p class="mb-4">
        The site takes webmentions at <code class="font-mono break-all">${endpoint}</code>.
      </p>
      ${
        blockedDomains.length === 0
          ? ''
          : html`<p>You take none from these sites:</p>
              <ul class="mb-4">
                ${blockedDomains.map(
                  (domain) =>
                    html`<li class="flex items-center justify-between gap-5 py-1">
                      ${domain} ${rowAction(shown, 'unblock', 'Unblock', { domain })}
                    </li>`,
                )}
              </ul>`
      }
      ${button(shown, 'stop', 'Take no more webmentions', 'btn-sm btn-outline')}
      <p class="text-small mt-3 text-(--muted)">What you approved stays on the site.</p>`,
  );
}

/** A link to a page of someone else, which gets no credit for it. */
function outside(address: string, label: string, style: string): Html {
  return html`<a class="link ${style}" href="${address}" rel="nofollow noopener noreferrer"
    >${label}</a
  >`;
}

function button(shown: ShownSite, action: string, label: string, style: string): Html {
  return form(shown, action, label, `btn border-base-content ${style}`);
}

function rowAction(
  shown: ShownSite,
  action: string,
  label: string,
  sent: Record<string, string>,
): Html {
  return form(shown, action, label, 'link text-small py-1', sent);
}

function form(
  { site }: ShownSite,
  action: string,
  label: string,
  style: string,
  sent: Record<string, string> = {},
): Html {
  return html`<form method="post" action="${webmentionsPath(site.name)}/${action}">
    ${Object.entries(sent).map(
      ([name, value]) => html`<input type="hidden" name="${name}" value="${value}" />`,
    )}
    <button class="${style}" type="submit">${label}</button>
  </form>`;
}
