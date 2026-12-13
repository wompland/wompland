import { Hono, type Context } from 'hono';

import type { ListConfig } from '../types.ts';
import type { AppDeps } from './app.ts';
import { blogrollCsp, PLAIN_CSP, riverCsp, setPageHeaders } from './csp.ts';
import { serverOrigin, type ServerOrigin } from './origin.ts';
import {
  blogrollPage,
  indexPage,
  notFoundPage,
  riverPage,
  type Html,
  type ListView,
} from './views.ts';

type Reply = Response | Promise<Response>;

/** The index of lists, plus a hosted blogroll and river for each one. */
export function pageRoutes(deps: AppDeps): Hono {
  const pages = new Hono();
  const view = (list: ListConfig) => listView(deps, list);
  const forList = (reply: (list: ListConfig, c: Context) => Reply) => (c: Context) => {
    const list = deps.whitelist().bySlug.get(c.req.param('slug') ?? '');
    return list ? reply(list, c) : notFound(c);
  };

  pages.get('/', (c) => {
    setPageHeaders(c, PLAIN_CSP);
    return c.html(indexPage(deps.whitelist().lists.map(view)));
  });
  pages.get(
    '/lists/:slug',
    forList((list, c) => c.redirect(`/lists/${list.slug}/`, 301)),
  );
  pages.get(
    '/lists/:slug/',
    forList((list, c) => clientPage(c, deps, blogroll(view(list)))),
  );
  pages.get(
    '/lists/:slug/river',
    forList((list, c) => clientPage(c, deps, river(view(list)))),
  );
  return pages;
}

interface ClientPage {
  csp: (origin: ServerOrigin) => string;
  render: (origin: ServerOrigin) => Html;
}

const blogroll = (list: ListView): ClientPage => ({
  csp: blogrollCsp,
  render: (origin) => blogrollPage(list, origin),
});

const river = (list: ListView): ClientPage => ({
  csp: riverCsp,
  render: (origin) => riverPage(list, origin),
});

function clientPage(c: Context, deps: AppDeps, page: ClientPage): Reply {
  const origin = serverOrigin(c, deps.config);
  setPageHeaders(c, page.csp(origin));
  return c.html(page.render(origin));
}

function notFound(c: Context): Reply {
  setPageHeaders(c, PLAIN_CSP);
  return c.html(notFoundPage(), 404);
}

/** Whitelist metadata wins over the OPML head, which wins over the bare URL. */
function listView(deps: AppDeps, list: ListConfig): ListView {
  const head = deps.store.lists.get(list.url)?.head ?? {};
  const view: ListView = {
    slug: list.slug,
    opmlUrl: list.url,
    title: list.title ?? head.title ?? list.url,
  };
  const description = list.description ?? head.description;
  if (description) view.description = description;
  return view;
}
