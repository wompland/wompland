import { html } from 'hono/html';

import type { FolderChoice } from '../http/folder.ts';
import type { ServerOrigin } from '../http/origin.ts';
import type { ShownRiver } from '../http/shown-river.ts';
import { escapeHtml } from '../parse/html.ts';
import { personPath } from '../river-path.ts';
import { folderMenu } from './folder-menu.ts';
import { GUIDE_PATH } from './guide.ts';
import { assetUrl, pageLayout, type Html } from './layout.ts';
import { readingProblem } from './rivers.ts';

/** Everything one person follows. */
export function personPage(name: string, rivers: ShownRiver[]): Html {
  const title = `Rivers by ${name}`;
  return pageLayout(
    { title },
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">${title}</h1>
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
                <a class="link" href="${river.path}embed">Embed</a>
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

export function riverPage(hosted: HostedRiver, folders: FolderChoice): Html {
  const { river, origin } = hosted;
  const { chosen } = folders;
  const folder = chosen === undefined ? '' : html` folder="${chosen}"`;
  return hostedPage(
    { view: 'river', title: chosen === undefined ? river.title : `${river.title}: ${chosen}` },
    hosted,
    html`${folderMenu(river.path, folders)}
      <river-river opml="${river.opmlUrl}" server="${origin.base}"${folder}></river-river>`,
  );
}

export function blogrollPage(hosted: HostedRiver): Html {
  const { river, origin } = hosted;
  return hostedPage(
    { view: 'blogroll', title: `${river.title}: blogroll` },
    hosted,
    html`<river-blogroll
      opml="${river.opmlUrl}"
      server="${origin.base}"
      socket="${origin.socket}/_ws/"
    ></river-blogroll>`,
  );
}

/**
 * The markup another site pastes to show this river's blogroll or river. The modules
 * default to the server they come from, so the elements need only the list.
 */
export function embedPage(hosted: HostedRiver): Html {
  if (hosted.river.isPrivate) return privateEmbedPage(hosted);
  const head = html`<script type="module" src="${assetUrl('copy-code.js')}"></script>`;
  return pageLayout(
    { title: `${hosted.river.title}: embed`, head },
    html`${riverHeader('embed', hosted)}
      <div class="flex flex-col gap-8" data-copyable>
        <section class="flex flex-col gap-3">
          <h2 class="text-h3 font-bold">Blogroll</h2>
          <p>
            The river's feeds, the most recently updated first. It updates live: when a feed
            gets new posts, the blogroll shows its new time.
          </p>
          <pre><code>${embedSnippet('blogroll', hosted)}</code></pre>
        </section>
        <section class="flex flex-col gap-3">
          <h2 class="text-h3 font-bold">River</h2>
          <p>The newest posts. It loads them once, and shows new ones when the page reloads.</p>
          <pre><code>${embedSnippet('river', hosted)}</code></pre>
        </section>
        <section class="flex flex-col gap-3">
          <p>
            Paste a snippet where the element goes on your page. To use both, keep one of the
            stylesheet links. The snippets work for as long as this river exists.
          </p>
          <p>
            <a class="link link-primary" href="${GUIDE_PATH}">The embedding guide</a> tells how
            to style the elements and what your Content Security Policy needs.
          </p>
        </section>
      </div>`,
  );
}

function privateEmbedPage(hosted: HostedRiver): Html {
  return pageLayout(
    { title: `${hosted.river.title}: embed` },
    html`${riverHeader('embed', hosted)}
      <p>
        A private river cannot be shown on another page, because only you can see it. To embed it,
        make it public first, on <a class="link link-primary" href="/">your rivers</a>.
      </p>`,
  );
}

export function notFoundPage(): Html {
  return pageLayout(
    { title: 'Not found' },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">Not found</h1>
      <p>There is no river here.</p>`,
  );
}

/** For an address that names a folder the river's list does not have. */
export function unknownFolderPage(river: ShownRiver, folder: string): Html {
  return pageLayout(
    { title: 'Folder not found' },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">Folder not found</h1>
      <p>
        ${river.title} has no folder named “${folder}”.
        <a class="link link-primary" href="${river.path}">See the whole river</a>.
      </p>`,
  );
}

type View = 'river' | 'blogroll' | 'embed';
type Embedded = Exclude<View, 'embed'>;

/** The style sheet comes after the page's own: see src/client/styles.css. */
function hostedPage(
  { view, title }: { view: Embedded; title: string },
  hosted: HostedRiver,
  element: Html,
): Html {
  const { river } = hosted;
  const head = html`<link rel="stylesheet" href="/static/client/river.css" />
    <script type="module" src="/static/client/river-${view}.js"></script>`;
  return pageLayout(
    { title, head },
    html`${riverHeader(view, hosted)} ${element}
      <noscript>
        <p>
          This page needs JavaScript.
          <a class="link link-primary" href="${river.opmlUrl}">The OPML list</a> has the same feeds.
        </p>
      </noscript>`,
  );
}

function riverHeader(view: View, { river, owner }: HostedRiver): Html {
  return html`<p class="text-small mb-4">
      ${
        river.isPrivate
          ? html`<a class="link" href="/">Your rivers</a>
              <span class="ml-2 font-semibold">Private, only you can see it</span>`
          : html`<a class="link" href="${personPath(owner)}">Rivers by ${owner}</a>`
      }
    </p>
    <h1 class="text-h2 md:text-h1 font-bold tracking-tight">${river.title}</h1>
    ${river.description ? html`<p class="mt-3">${river.description}</p>` : ''}
    ${river.isPrivate ? html`<div class="mt-3">${readingProblem(river.reading)}</div>` : ''}
    <nav
      aria-label="This river"
      class="border-base-content text-small mt-4 mb-6 flex flex-wrap gap-x-6 gap-y-2 border-b-2 pb-3"
    >
      ${viewLink('River', river.path, view === 'river')}
      ${viewLink('Blogroll', `${river.path}blogroll`, view === 'blogroll')}
      <a class="hover:underline" href="${river.opmlUrl}">OPML</a>
      ${viewLink('Embed', `${river.path}embed`, view === 'embed')}
    </nav>`;
}

function viewLink(label: string, href: string, current: boolean): Html {
  return current
    ? html`<a class="font-bold underline" href="${href}" aria-current="page">${label}</a>`
    : html`<a class="hover:underline" href="${href}">${label}</a>`;
}

function embedSnippet(element: Embedded, { river, origin }: HostedRiver): string {
  const files = `${origin.base}static/client`;
  return [
    '<link',
    '  rel="stylesheet"',
    `  href="${files}/river.css"`,
    '/>',
    '<script',
    '  type="module"',
    `  src="${files}/river-${element}.js"`,
    '></script>',
    `<river-${element}`,
    `  opml="${escapeHtml(river.opmlUrl)}"`,
    `></river-${element}>`,
  ].join('\n');
}
