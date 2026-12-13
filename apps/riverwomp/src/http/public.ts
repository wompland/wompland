import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';

import type { River } from '../db/store.ts';
import { personPath, riverPath } from '../river-path.ts';
import type { Html } from '../ui/layout.ts';
import {
  blogrollPage,
  notFoundPage,
  personPage,
  riverPage,
  type HostedRiver,
} from '../ui/public.ts';
import { feedListBody, riverBody, sendError, sendJson } from './api.ts';
import type { AppDeps } from './app.ts';
import { blogrollCsp, PLAIN_CSP, riverCsp, setPageHeaders } from './csp.ts';
import { serverOrigin, type ServerOrigin } from './origin.ts';
import { shownRiver } from './shown-river.ts';

/**
 * How long readers may remember a redirect. They could keep one forever, but
 * someone else may take the old username.
 */
const REDIRECT_MAX_AGE_SECONDS = 24 * 60 * 60;

type Reply = Response | Promise<Response>;

/** A river and its owner's public name. */
interface Found {
  river: River;
  owner: string;
}

/** A page that shows one river through one of the embeds. */
interface HostedPage {
  csp: (origin: ServerOrigin) => string;
  render: (hosted: HostedRiver) => Html;
}

/**
 * Everyone's rivers, at `/r/<username>/<slug>/`, open to anyone. The owner's id and
 * earlier usernames redirect to the current one. An address that shows nothing is a
 * 404 whether or not it names a person, so ids reveal nothing.
 */
export function publicRoutes(deps: AppDeps): Hono {
  const { store } = deps;
  const { usernames } = store;

  const atPerson = (reply: (c: Context, owner: string, rivers: River[]) => Reply) => {
    return (c: Context) => {
      const name = c.req.param('owner') ?? '';
      const ownerId = usernames.ownerNamed(name);
      const rivers = store.rivers.listFor(ownerId);
      if (rivers.length === 0) return notFound(c);
      const owner = usernames.publicNameOf(ownerId);
      return name === owner ? reply(c, owner, rivers) : moved(c, personPath(owner));
    };
  };

  /** `file` is what follows the river's path, so a redirect leads to the same one. */
  const atRiver = (
    file: string,
    reply: (c: Context, found: Found) => Reply,
    missing = notFound,
  ) => {
    return (c: Context) => {
      const name = c.req.param('owner') ?? '';
      const ownerId = usernames.ownerNamed(name);
      const river = store.rivers.findBySlug(ownerId, c.req.param('slug') ?? '');
      if (!river) return missing(c);
      const owner = usernames.publicNameOf(ownerId);
      if (name !== owner) return moved(c, riverPath(owner, river.slug) + file);
      return reply(c, { river, owner });
    };
  };

  const page = (file: string, { csp, render }: HostedPage) =>
    atRiver(file, (c, { river, owner }) => {
      const origin = serverOrigin(c, deps.config);
      setPageHeaders(c, csp(origin));
      return c.html(render({ river: shownRiver(store, river), owner, origin }));
    });

  const json = (file: string, body: (deps: AppDeps, opmlUrl: string) => unknown) =>
    atRiver(file, (c, { river }) => sendJson(c, body(deps, river.opmlUrl)), missingFile);

  const personWithoutSlash = atPerson((c, owner) => moved(c, personPath(owner)));
  const person = atPerson((c, owner, rivers) => {
    setPageHeaders(c, PLAIN_CSP);
    const shown = rivers.map((river) => shownRiver(store, river));
    return c.html(personPage(owner, shown));
  });
  const riverWithoutSlash = atRiver('', (c, { river, owner }) =>
    moved(c, riverPath(owner, river.slug)),
  );

  return new Hono()
    .get('/r/:owner', personWithoutSlash)
    .get('/r/:owner/', person)
    .get('/r/:owner/:slug', riverWithoutSlash)
    .get('/r/:owner/:slug/', page('', { csp: riverCsp, render: riverPage }))
    .get('/r/:owner/:slug/blogroll', page('blogroll', { csp: blogrollCsp, render: blogrollPage }))
    .get('/r/:owner/:slug/river.json', cors(), json('river.json', riverBody))
    .get('/r/:owner/:slug/blogroll.json', cors(), json('blogroll.json', feedListBody))
    .get('/r/*', notFound);
}

function moved(c: Context, path: string): Response {
  c.header('Cache-Control', `public, max-age=${REDIRECT_MAX_AGE_SECONDS}`);
  return c.redirect(path, 301);
}

function notFound(c: Context): Reply {
  setPageHeaders(c, PLAIN_CSP);
  return c.html(notFoundPage(), 404);
}

function missingFile(c: Context): Response {
  return sendError(c, 404, 'There is no river here.');
}
