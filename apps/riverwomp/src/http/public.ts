import { pageCsp, type Csp } from '@wompland/pages';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { every } from 'hono/combine';
import { cors } from 'hono/cors';

import type { ListCopy, River } from '../db/store.ts';
import { personPath, riverPath } from '../river-path.ts';
import { GUIDE_PATH, guidePage } from '../ui/guide.ts';
import type { Html } from '../ui/layout.ts';
import {
  blogrollPage,
  embedPage,
  notFoundPage,
  personPage,
  riverPage,
  unknownFolderPage,
  type HostedRiver,
} from '../ui/public.ts';
import { feedListBody, riverBody, sendError, sendJson } from './api.ts';
import type { AppDeps } from './app.ts';
import { blogrollCsp, embedCsp, riverCsp, setPageHeaders } from './csp.ts';
import { askedFolder, folderChoice, type FolderChoice } from './folder.ts';
import { serverOrigin, type ServerOrigin } from './origin.ts';
import { shownRiver } from './shown-river.ts';
import { seenBy } from './viewer.ts';

/**
 * How long readers may remember a redirect. They could keep one forever, but
 * someone else may take the old username.
 */
const REDIRECT_MAX_AGE_SECONDS = 24 * 60 * 60;

type Reply = Response | Promise<Response>;

/** A person's rivers, under their public name. */
interface Person {
  owner: string;
  rivers: River[];
}

/** A river and its owner's public name. */
interface Found {
  river: River;
  owner: string;
}

/** What the lookups hand to the reply. */
interface PublicEnv {
  Variables: { person: Person; found: Found; folders: FolderChoice };
}

/** A page that shows one river through one of the embeds. */
interface HostedPage {
  csp: (origin: ServerOrigin, issuer: string | undefined) => Csp;
  render: (hosted: HostedRiver) => Html;
}

const letThrough: MiddlewareHandler = (_c, next) => next();

/**
 * Everyone's rivers, at `/r/<username>/<slug>/`. A public one is open to anyone. A private
 * one is there for its owner, and for anyone else it is like one that does not exist. The
 * owner's id and earlier usernames redirect to the current one. An address that shows
 * nothing is a 404 whether or not it names a person, so ids reveal nothing. Each page is
 * the same for everyone who may see it, but a person's browser opening one may first sign in
 * silently, so its header shows who they are and their private rivers open.
 */
export function publicRoutes(deps: AppDeps): Hono<PublicEnv> {
  const { store } = deps;
  const { usernames } = store;
  const issuer = deps.config.signIn?.issuer;
  const signInSilently = deps.signIn?.silentSignIn ?? letThrough;
  const guide = guidePage();

  const notFound = (c: Context): Reply => {
    setPageHeaders(c, pageCsp(issuer));
    return c.html(notFoundPage(), 404);
  };

  const findPerson: MiddlewareHandler<PublicEnv> = async (c, next) => {
    const name = c.req.param('owner') ?? '';
    const ownerId = usernames.ownerNamed(name);
    const rivers = store.rivers.listFor(ownerId).filter((river) => !river.isPrivate);
    if (rivers.length === 0) return notFound(c);
    const owner = usernames.publicNameOf(ownerId);
    if (name !== owner) return moved(c, personPath(owner));
    c.set('person', { owner, rivers });
    await next();
  };

  const riverAt = (c: Context): River | undefined =>
    store.rivers.findBySlug(
      usernames.ownerNamed(c.req.param('owner') ?? ''),
      c.req.param('slug') ?? '',
    );

  /** `file` is what follows the river's path, so a redirect leads to the same one. */
  const findRiver =
    (file: string, missing: (c: Context) => Reply = notFound): MiddlewareHandler<PublicEnv> =>
    async (c, next) => {
      const river = riverAt(c);
      const seen = await seenBy(c, deps, (viewer) =>
        river && store.visibility.maySeeRiver(river, viewer) ? river : undefined,
      );
      if (!seen) return missing(c);
      const owner = usernames.publicNameOf(seen.shown.owner);
      if (c.req.param('owner') !== owner) {
        return moved(c, riverPath(owner, seen.shown.slug) + file);
      }
      c.set('found', { river: seen.shown, owner });
      await next();
    };

  /**
   * Finds the river of a page. When there is none that anyone may see, the person may own a
   * private one there, so their browser signs in first. It does so for a river that does not
   * exist too, since going to sign in would otherwise say that there is a private one.
   */
  const findPage = (file: string): MiddlewareHandler<PublicEnv> => {
    const signInFirst: MiddlewareHandler = (c, next) =>
      riverAt(c)?.isPrivate === false ? next() : signInSilently(c, next);
    return every(signInFirst, findRiver(file)) as MiddlewareHandler<PublicEnv>;
  };

  const chooseFolder: MiddlewareHandler<PublicEnv> = async (c, next) => {
    const { river } = c.var.found;
    const asked = askedFolder(c);
    const folders = folderChoice(store, store.visibility.copyShownBy(river), asked);
    if (!folders) {
      setPageHeaders(c, pageCsp(issuer));
      return c.html(unknownFolderPage(shownRiver(store, river), asked ?? ''), 404);
    }
    c.set('folders', folders);
    await next();
  };

  const person = (c: Context<PublicEnv>) => {
    const { owner, rivers } = c.var.person;
    setPageHeaders(c, pageCsp(issuer));
    return c.html(
      personPage(
        owner,
        rivers.map((river) => shownRiver(store, river)),
      ),
    );
  };

  const page =
    ({ csp, render }: HostedPage) =>
    (c: Context<PublicEnv>) => {
      const { river, owner } = c.var.found;
      const origin = serverOrigin(c, deps.config);
      setPageHeaders(c, csp(origin, issuer));
      return c.html(render({ river: shownRiver(store, river), owner, origin }));
    };

  const showRiver = (c: Context<PublicEnv>) =>
    page({ csp: riverCsp, render: (hosted) => riverPage(hosted, c.var.folders) })(c);

  const json = (body: (deps: AppDeps, copy: ListCopy) => unknown) => (c: Context<PublicEnv>) =>
    sendJson(c, body(deps, store.visibility.copyShownBy(c.var.found.river)));

  const personWithoutSlash = (c: Context<PublicEnv>) => moved(c, personPath(c.var.person.owner));
  const riverWithoutSlash = (c: Context<PublicEnv>) => {
    const { river, owner } = c.var.found;
    return moved(c, riverPath(owner, river.slug));
  };

  return new Hono<PublicEnv>()
    .get(GUIDE_PATH, signInSilently, (c) => {
      setPageHeaders(c, pageCsp(issuer));
      return c.html(guide);
    })
    .get('/r/:owner', findPerson, personWithoutSlash)
    .get('/r/:owner/', findPerson, signInSilently, person)
    .get('/r/:owner/:slug', findPage(''), riverWithoutSlash)
    .get('/r/:owner/:slug/', findPage(''), chooseFolder, signInSilently, showRiver)
    .get(
      '/r/:owner/:slug/blogroll',
      findPage('blogroll'),
      signInSilently,
      page({ csp: blogrollCsp, render: blogrollPage }),
    )
    .get(
      '/r/:owner/:slug/embed',
      findPage('embed'),
      signInSilently,
      page({ csp: embedCsp, render: embedPage }),
    )
    .get(
      '/r/:owner/:slug/river.json',
      cors(),
      findRiver('river.json', missingFile),
      json(riverBody),
    )
    .get(
      '/r/:owner/:slug/blogroll.json',
      cors(),
      findRiver('blogroll.json', missingFile),
      json(feedListBody),
    )
    .get('/r/*', notFound);
}

/** The query comes along, so a folder's address leads to the same folder. */
function moved(c: Context, path: string): Response {
  c.header('Cache-Control', `public, max-age=${REDIRECT_MAX_AGE_SECONDS}`);
  return c.redirect(path + new URL(c.req.url).search, 301);
}

function missingFile(c: Context): Response {
  return sendError(c, 404, 'There is no river here.');
}
