import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';

import type { ServerOrigin } from './origin.ts';

export type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

/** A whitelisted list as the pages show it. */
export interface ListView {
  slug: string;
  opmlUrl: string;
  title: string;
  description?: string;
}

function layout(title: string, body: Html, head: Html = html``): Html {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${head}
<link rel="stylesheet" href="/static/site.css">
</head>
<body>
<main class="page">
${body}
</main>
</body>
</html>`;
}

function listLinks(list: ListView, current: 'blogroll' | 'river'): Html {
  const link = (name: typeof current, href: string, label: string) =>
    name === current ? html`<strong>${label}</strong>` : html`<a href="${href}">${label}</a>`;
  return html`<nav class="list-nav">
  ${link('blogroll', `/lists/${list.slug}/`, 'Blogroll')} &middot;
  ${link('river', `/lists/${list.slug}/river`, 'River')} &middot;
  <a href="${list.opmlUrl}">OPML</a>
</nav>`;
}

function listHeader(list: ListView, current: 'blogroll' | 'river'): Html {
  return html`<p class="back"><a href="/">&larr; All lists</a></p>
<h1>${list.title}</h1>
${list.description ? html`<p class="description">${list.description}</p>` : ''}
<p class="source">From the OPML list <a href="${list.opmlUrl}">${list.opmlUrl}</a>.</p>
${listLinks(list, current)}`;
}

export function indexPage(lists: ListView[]): Html {
  const rows = lists.map(
    (list) => html`<li class="list">
  <h2>${list.title}</h2>
  ${list.description ? html`<p>${list.description}</p>` : ''}
  <p>
    <a href="/lists/${list.slug}/">Blogroll</a> &middot;
    <a href="/lists/${list.slug}/river">River</a> &middot;
    <a href="${list.opmlUrl}">OPML</a>
  </p>
</li>`,
  );
  const body = lists.length
    ? html`<ul class="lists">${rows}</ul>`
    : html`<p>No lists are configured. Add OPML URLs to whitelist.json.</p>`;
  return layout(
    'River',
    html`<h1>River</h1><p>Blogrolls and rivers for these OPML lists.</p>${body}`,
  );
}

export function blogrollPage(list: ListView, origin: ServerOrigin): Html {
  const body = html`${listHeader(list, 'blogroll')}
<river-blogroll
  opml="${list.opmlUrl}"
  server="${origin.base}"
  socket="${origin.socket}/_ws/"
></river-blogroll>
<noscript><p>The blogroll needs JavaScript. <a href="${list.opmlUrl}">The OPML file</a> has the same feeds.</p></noscript>`;
  return layout(`${list.title}: blogroll`, body, blogrollIncludes);
}

export function riverPage(list: ListView, origin: ServerOrigin): Html {
  const body = html`${listHeader(list, 'river')}
<river-river opml="${list.opmlUrl}" server="${origin.base}"></river-river>
<noscript><p>The river needs JavaScript. <a href="${list.opmlUrl}">The OPML file</a> has the same feeds.</p></noscript>`;
  return layout(`${list.title}: river`, body, riverIncludes);
}

export function notFoundPage(): Html {
  return layout(
    'Not found',
    html`<h1>Not found</h1><p>There is no list here. <a href="/">See every list</a>.</p>`,
  );
}

const blogrollIncludes = html`<link rel="stylesheet" href="/static/client/river.css">
<script type="module" src="/static/client/river-blogroll.js"></script>`;

const riverIncludes = html`<link rel="stylesheet" href="/static/client/river.css">
<script type="module" src="/static/client/river-river.js"></script>`;
