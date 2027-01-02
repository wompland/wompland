import { html } from 'hono/html';

import type { SiteDomain } from '../db/domains.ts';
import { NO_COMMITS } from '../git.ts';
import { publishedAt } from '../releases.ts';
import { githubNameOf, type BuildFailure, type ReleaseId, type Site } from '../site.ts';
import { MDWEB } from '../starter.ts';
import { addresses, type NewDomain } from './addresses.ts';
import { heading, siteLayout, type ShownSite } from './admin.ts';
import { pageHeading } from './heading.ts';
import { pageLayout, type Html } from './layout.ts';
import { moment, seconds } from './moments.ts';
import { notice } from './notice.ts';
import { waiting } from './waiting.ts';
import { webhookSection, type ShownWebhook } from './webhook.ts';

export interface SitePageProps {
  site: Site;
  shown: ShownSite;
  /** The main one. */
  address: string;
  /** The one that it always has. */
  ownAddress: string;
  domains: SiteDomain[];
  /** What the person typed, when it could not be added. */
  newDomain?: NewDomain | undefined;
  webhook: ShownWebhook | undefined;
  /** Whether a build or an update is still to come. */
  isBusy: boolean;
  publicKey: string;
  /** From new to old. */
  releases: ReleaseId[];
}

export function sitePage(props: SitePageProps): Html {
  const { site, isBusy } = props;
  const body = isBusy ? working(props) : atRest(props);
  if (site.savedAt === 0) {
    return pageLayout(site.name, html`${pageHeading(site.name)}${body}`, { isWaiting: isBusy });
  }
  return siteLayout(
    {
      shown: props.shown,
      place: 'hosting',
      title: `Hosting of ${site.name}`,
      scripts: isBusy ? ['waiting.js'] : [],
    },
    html`${heading('Hosting')}
      <div class="max-w-3xl">${body}</div>`,
  );
}

function working(props: SitePageProps): Html {
  if (props.site.liveRelease !== undefined) {
    return html`<div class="mb-6">${waiting('Updating the site…')}</div>
      ${overview(props)}`;
  }
  return waiting('Setting up the site. The first time can take a minute.');
}

function atRest(props: SitePageProps): Html {
  const { site } = props;
  if (site.savedAt === 0 && site.syncProblem === NO_COMMITS) {
    return html`${starting(site)} ${removal(site)}`;
  }
  return html`${problems(site)} ${site.savedAt > 0 ? overview(props) : connecting(props)}
  ${site.liveRelease === undefined ? removal(site) : ''}`;
}

function problems({ failure, syncProblem, liveRelease }: Site): Html {
  return html`${failure && failedBuild(failure, liveRelease !== undefined)}
  ${
    syncProblem &&
    notice(
      html`<p class="font-semibold">The site and its repository are not the same.</p>
        <pre class="text-small mt-2 whitespace-pre-wrap">${syncProblem}</pre>`,
    )
  }`;
}

function failedBuild({ at, log }: BuildFailure, isLive: boolean): Html {
  return notice(
    html`<p class="font-semibold">The build failed on ${moment(new Date(at))}.</p>
      ${isLive ? html`<p>Visitors still see what was live before.</p>` : ''}
      <pre
        class="text-small bg-base-200 text-base-content mt-3 max-h-96 overflow-auto p-3 whitespace-pre-wrap"
      >
${log}</pre>`,
  );
}

/** What to do before SiteWomp can get the files. */
function connecting({ site, publicKey }: SitePageProps): Html {
  const repository = githubNameOf(site);
  return html`<ol class="mb-6 list-decimal space-y-4 pl-6">
      <li>
        <p>Copy this key. It lets SiteWomp into this one repository.</p>
        <pre class="bg-base-200 text-small mt-2 p-3 break-all whitespace-pre-wrap select-all">
${publicKey}</pre>
      </li>
      <li>
        <a class="link link-primary" href="https://github.com/${repository}/settings/keys/new"
          >Add it to ${repository} on GitHub</a
        >, with <b>Allow write access</b> ticked. SiteWomp pushes your changes with it.
      </li>
      <li>Come back here, and get the files.</li>
    </ol>
    ${button(site, 'update', 'Get the files', 'btn-primary')}`;
}

/** SiteWomp got in, and found nothing there. */
function starting(site: Site): Html {
  return html`<p class="mb-3">
      SiteWomp can reach the repository. It is empty, so there is nothing to publish yet.
    </p>
    <p class="mb-6">
      Start with <a class="link link-primary" href="${MDWEB.repository}">${MDWEB.name}</a>, a
      finished blog with pages, posts and a wiki. You can change all of it. Or push files of your
      own, and then get them.
    </p>
    <div class="flex flex-wrap gap-3">
      ${button(site, 'start', `Start with ${MDWEB.name}`, 'btn-primary')}
      ${button(site, 'update', 'Get the files', 'btn-outline border-base-content')}
    </div>`;
}

function overview(props: SitePageProps): Html {
  const { site, address, releases } = props;
  return html`${site.liveRelease && html`<p class="mb-2"><a class="link link-primary" href="${address}">${address}</a></p>`}
    <p class="text-small mb-6 text-(--muted)">
      ${site.tookMs === undefined ? 'It is not live yet.' : `The last save took ${seconds(site.tookMs)} to go live.`}
    </p>
    <div class="mb-2 flex flex-wrap gap-3">
      ${button(site, 'build', 'Build', 'btn-primary')}
      ${button(site, 'update', 'Update', 'btn-outline border-base-content')}
    </div>
    <p class="text-small mb-8 text-(--muted)">
      <b>Build</b> puts the files on the server live. <b>Update</b> first gets what was pushed to
      the repository.
    </p>
    ${releases.length === 0 ? '' : releaseList(site, releases)}
    ${webhookSection(site, props.webhook)} ${addresses(props)}`;
}

function releaseList(site: Site, releases: ReleaseId[]): Html {
  return html`<h2 class="text-h3 mb-3 font-bold">Releases</h2>
    <ul class="border-base-content mb-3 border-t-2">
      ${releases.map(
        (release) =>
          html`<li
            class="border-base-content flex flex-wrap items-center justify-between gap-3 border-b-2 py-3"
          >
            <span>${moment(publishedAt(release))}</span>
            ${release === site.liveRelease ? html`<b>Live</b>` : rollBack(site, release)}
          </li>`,
      )}
    </ul>
    <p class="text-small text-(--muted)">
      Going back does not change the files of the site, so the next build publishes them again.
    </p>`;
}

function rollBack({ name }: Site, release: ReleaseId): Html {
  return html`<form method="post" action="/sites/${name}/rollback">
    <input type="hidden" name="release" value="${release}" />
    <button class="link text-small py-1" type="submit">
      Go back<span class="sr-only"> to ${moment(publishedAt(release))}</span>
    </button>
  </form>`;
}

function removal(site: Site): Html {
  return html`<div class="border-base-content mt-10 border-t-2 pt-4">
    <p class="text-small mb-3 text-(--muted)">
      This site was never live. Removing it does not change its repository.
    </p>
    ${button(site, 'remove', 'Remove site', 'btn-sm btn-outline border-base-content')}
  </div>`;
}

function button(
  { name }: Site,
  action: 'build' | 'update' | 'start' | 'remove',
  label: string,
  style: string,
): Html {
  return html`<form method="post" action="/sites/${name}/${action}">
    <button class="btn ${style}" type="submit">${label}</button>
  </form>`;
}
