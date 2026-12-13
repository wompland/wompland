import { html } from 'hono/html';

import type { ServerOrigin } from '../http/origin.ts';
import type { ShownRiver } from '../http/shown-river.ts';
import { personPath } from '../river-path.ts';
import { publicLayout, type Html } from './layout.ts';

/** Everything one person follows. */
export function personPage(name: string, rivers: ShownRiver[]): Html {
  const title = `Rivers by ${name}`;
  return publicLayout(
    { title },
    html`<h1 class="text-h1 mb-6 font-bold tracking-tight">${title}</h1>
      <ul class="border-base-content divide-base-content divide-y-2 border-y-2">
        ${rivers.map(
          (river) =>
            html`<li class="flex flex-col gap-1 py-4">
              <h2 class="text-h3 font-bold">
                <a class="link link-primary" href="${river.path}">${river.title}</a>
              </h2>
              ${river.description ? html`<p>${river.description}</p>` : ''}
              <p class="text-small flex gap-4">
                <a class="link" href="${river.path}blogroll">Blogroll</a>
                <a class="link" href="${river.opmlUrl}">OPML</a>
              </p>
            </li>`,
        )}
      </ul>`,
  );
}

/** A river or its blogroll, and the server whose API the page's element asks. */
export interface HostedRiver {
  river: ShownRiver;
  /** The public name of the river's owner. */
  owner: string;
  origin: ServerOrigin;
}

export function riverPage(hosted: HostedRiver): Html {
  const { river, origin } = hosted;
  return hostedPage(
    'river',
    hosted,
    html`<river-river opml="${river.opmlUrl}" server="${origin.base}"></river-river>`,
  );
}

export function blogrollPage(hosted: HostedRiver): Html {
  const { river, origin } = hosted;
  return hostedPage(
    'blogroll',
    hosted,
    html`<river-blogroll
      opml="${river.opmlUrl}"
      server="${origin.base}"
      socket="${origin.socket}/_ws/"
    ></river-blogroll>`,
  );
}

export function notFoundPage(): Html {
  return publicLayout(
    { title: 'Not found' },
    html`<h1 class="text-h1 mb-4 font-bold tracking-tight">Not found</h1>
      <p>There is no river here.</p>`,
  );
}

type View = 'river' | 'blogroll';

/** The style sheet comes after the page's own: see src/client/styles.css. */
function hostedPage(view: View, { river, owner }: HostedRiver, element: Html): Html {
  const head = html`<link rel="stylesheet" href="/static/client/river.css" />
    <script type="module" src="/static/client/river-${view}.js"></script>`;
  return publicLayout(
    { title: view === 'river' ? river.title : `${river.title}: blogroll`, head },
    html`<p class="text-small mb-4">
        <a class="link" href="${personPath(owner)}">Rivers by ${owner}</a>
      </p>
      <h1 class="text-h2 md:text-h1 font-bold tracking-tight">${river.title}</h1>
      ${river.description ? html`<p class="mt-3">${river.description}</p>` : ''}
      <nav
        aria-label="This river"
        class="border-base-content text-small mt-4 mb-6 flex flex-wrap gap-x-6 gap-y-2 border-b-2 pb-3"
      >
        ${viewLink('River', river.path, view === 'river')}
        ${viewLink('Blogroll', `${river.path}blogroll`, view === 'blogroll')}
        <a class="hover:underline" href="${river.opmlUrl}">OPML</a>
      </nav>
      ${element}
      <noscript>
        <p>
          This page needs JavaScript.
          <a class="link" href="${river.opmlUrl}">The OPML list</a> has the same feeds.
        </p>
      </noscript>`,
  );
}

function viewLink(label: string, href: string, current: boolean): Html {
  return current
    ? html`<a class="font-bold underline" href="${href}" aria-current="page">${label}</a>`
    : html`<a class="hover:underline" href="${href}">${label}</a>`;
}
