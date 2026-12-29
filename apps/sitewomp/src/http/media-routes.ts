import type { OidcEnv } from '@wompland/oidc-client';
import type { OutboundFetch } from '@wompland/outbound';
import { Hono } from 'hono';

import type { Config } from '../config.ts';
import { readCitedPage } from '../content/cited-page.ts';
import type { Entry } from '../content/collections.ts';
import { MediaRenaming } from '../content/media-renaming.ts';
import {
  inAddress,
  isNamedIn,
  type MediaFile,
  type MediaLibrary,
  type Upload,
} from '../content/media.ts';
import type { Sites } from '../db/sites.ts';
import type { Media } from '../site-config.ts';
import type { Site } from '../site.ts';
import { mediaPath } from '../ui/admin.ts';
import { entryPath, publishingPage, unreadablePage } from '../ui/collection.ts';
import { byTime, summaryOf } from '../ui/entry-summary.ts';
import { MEDIA_VIEWS, mediaFilePage, mediaPage, shownFile, type MediaUse } from '../ui/media.ts';
import { BuildIsRunning } from '../content/content-files.ts';
import { personIdOf, type PersonId } from '../site.ts';
import { SiteProblem } from '../site-problem.ts';
import { Turns } from '../turns.ts';
import { formText } from './form-text.ts';
import { pageSender, siteFinder, type PersonContext } from './own-site.ts';
import {
  authorOf,
  problemIn,
  siteContentReader,
  type SiteContent,
  type SiteContentDeps,
} from './site-content.ts';

/** In one request. src/client/media-library.ts sends more in several. */
const MAX_FILES = 50;

export interface MediaRoutesDeps extends SiteContentDeps {
  sites: Sites;
  media: MediaLibrary;
  /** Gets the pages that posts are about. */
  fetchPage: OutboundFetch;
  config: Pick<Config, 'signIn'>;
}

type MediaHandler = (
  c: PersonContext,
  asked: SiteContent & { site: Site; media: Media },
) => Response | Promise<Response>;

/** The pictures and other files of a site, and what a cited page says about itself. */
export function mediaRoutes(deps: MediaRoutesDeps): Hono<OidcEnv> {
  const { sites, live, media: library, collections, fetchPage, config } = deps;
  const renaming = new MediaRenaming(deps);
  const page = pageSender(config.signIn.issuer);
  const withSite = siteFinder(sites);
  const contentOf = siteContentReader(deps);
  /** One for each person, because it needs a lot of memory, and a slow one must not stop the others. */
  const uploading = new Map<PersonId, Turns>();
  const turnsOf = (person: PersonId) => {
    const turns = uploading.get(person) ?? new Turns();
    uploading.set(person, turns);
    return turns;
  };

  const withMedia = (handle: MediaHandler) =>
    withSite(async (c, site) => {
      try {
        const content = await contentOf(site);
        const media = content.config?.media;
        return media === undefined ? c.notFound() : await handle(c, { ...content, site, media });
      } catch (error) {
        const isRunning = error instanceof BuildIsRunning;
        const problem = isRunning
          ? 'The site is going live. Try again in a moment.'
          : problemIn(error);
        if (wantsJson(c)) return c.json({ problem }, 409);
        return page(c, isRunning ? publishingPage(site) : unreadablePage(site, problem), 409);
      }
    });

  const routes = new Hono<OidcEnv>().basePath('/sites/:name');

  routes.get(
    '/media',
    withMedia(async (c, { shown, site, media }) => {
      const files = await library.list(site, media);
      if (wantsJson(c)) {
        return c.json(files.map((file) => shownFile(shown, media, file)));
      }
      const view = MEDIA_VIEWS.find((one) => one === c.req.query('view')) ?? 'all';
      const filter = { view, words: (c.req.query('q') ?? '').trim() };
      return page(c, mediaPage(shown, { media, files, filter }));
    }),
  );

  /** The entries that name a file, from new to old. It can miss some when not all can be read now. */
  const usesOf = async (site: Site, { config }: SiteContent, media: Media, file: MediaFile) => {
    const now = Temporal.Now.instant();
    const uses: MediaUse[] = [];
    let isComplete = true;
    for (const [name, collection] of Object.entries(config?.collections ?? {})) {
      const look = (entry: Entry) => {
        if (entry.problem !== undefined) isComplete = false;
        if (!isNamedIn(entry, file, media)) return;
        const path = entryPath(site.name, name, entry.name);
        uses.push({ path, entry: summaryOf(collection, entry, now) });
      };
      try {
        await collections.list(site, collection, look);
      } catch (error) {
        // The person can still copy the address or delete the file.
        if (!(error instanceof BuildIsRunning || error instanceof SiteProblem)) throw error;
        isComplete = false;
      }
    }
    return { uses: uses.toSorted((a, b) => byTime(a.entry, b.entry)), isComplete };
  };

  const fileNamed = async (site: Site, media: Media, name: string) => {
    const path = `${media.folder}/${name}`;
    return (await library.list(site, media)).find((one) => one.path === path);
  };

  const showFile = async (
    c: PersonContext,
    content: SiteContent & { site: Site; media: Media },
    file: MediaFile,
    refused?: { problem: string; typed: string },
  ) => {
    const { shown, site, media, timeZone } = content;
    const used = await usesOf(site, content, media, file);
    const body = mediaFilePage(shown, { media, file, ...used, timeZone, refused });
    return page(c, body, refused === undefined ? 200 : 409);
  };

  routes.get(
    '/media/about/:file{.+}',
    withMedia(async (c, content) => {
      const file = await fileNamed(content.site, content.media, c.req.param('file') ?? '');
      return file === undefined ? c.notFound() : showFile(c, content, file);
    }),
  );

  routes.post(
    '/media/rename',
    withMedia(async (c, content) => {
      const { site, media, config } = content;
      const file = await fileNamed(site, media, await formText(c, 'name'));
      if (file === undefined || config === undefined) return c.notFound();
      const typed = await formText(c, 'new-name');
      const wanted = { file, typed, hosts: live.hostsOf(site.name) };
      try {
        const path = await turnsOf(personIdOf(c.var.user.sub)).take(() =>
          renaming.rename(site, { ...config, media }, wanted, authorOf(site)),
        );
        const name = path.slice(media.folder.length + 1);
        return c.redirect(`${mediaPath(site.name)}/about/${inAddress(name)}`, 303);
      } catch (error) {
        if (error instanceof BuildIsRunning) throw error;
        return showFile(c, content, file, { problem: problemIn(error), typed });
      }
    }),
  );

  routes.post(
    '/media',
    withMedia(async (c, { shown, site, media }) => {
      try {
        const added = await turnsOf(personIdOf(c.var.user.sub)).take(async () =>
          library.add(site, media, await uploadsIn(c), authorOf(site)),
        );
        if (wantsJson(c)) return c.json(added.map((file) => shownFile(shown, media, file)));
        return c.redirect(mediaPath(site.name), 303);
      } catch (error) {
        const problem = problemIn(error);
        if (wantsJson(c)) return c.json({ problem }, 409);
        return page(
          c,
          mediaPage(shown, { media, files: await library.list(site, media), problem }),
        );
      }
    }),
  );

  routes.post(
    '/media/delete',
    withMedia(async (c, { site, media }) => {
      await library.remove(site, media, await formText(c, 'name'), authorOf(site));
      return c.redirect(mediaPath(site.name), 303);
    }),
  );

  routes.get(
    '/media/files/:file{.+}',
    withMedia(async (c, { site, media }) => {
      const file = await library.open(site, media, c.req.param('file') ?? '');
      if (file === undefined) return c.notFound();
      // Hono leaves out the content by itself, but the file would stay open.
      if (c.req.method === 'HEAD') await file.content.cancel();
      return c.body(file.content, 200, {
        'Content-Length': String(file.size),
        'Content-Type': file.type,
        // A drawing can have a script in it. Here it is only a picture.
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=86400',
      });
    }),
  );

  routes.post(
    '/cite',
    withSite(async (c) => {
      try {
        return c.json(await readCitedPage(fetchPage, (await formText(c, 'url')).trim()));
      } catch (error) {
        return c.json({ problem: problemIn(error) }, 409);
      }
    }),
  );

  return routes;
}

const wantsJson = (c: PersonContext) => c.req.header('accept') === 'application/json';

async function uploadsIn(c: PersonContext): Promise<Upload[]> {
  const type = c.req.header('content-type') ?? '';
  const content = Buffer.from(await c.req.arrayBuffer());
  refuseManyParts(content, type);
  const form = await new Response(content, { headers: { 'Content-Type': type } }).formData();
  const files = form.getAll('file').filter((file) => typeof file !== 'string');
  return Promise.all(
    files.map(async (file) => ({
      name: file.name,
      content: new Uint8Array(await file.arrayBuffer()),
    })),
  );
}

/** Each part of a form takes memory and time, however small it is, so this looks before anything reads them. */
function refuseManyParts(content: Buffer, type: string): void {
  // Only as browsers write it. What reads the form understands more, such as a second type after a comma.
  const [, boundary] = /^multipart\/form-data;\s*boundary="?([^";,\\]+)"?$/i.exec(type) ?? [];
  if (boundary === undefined) throw new SiteProblem('There are no files in it.');
  let at = -1;
  for (let count = 0; (at = content.indexOf(`--${boundary}`, at + 1)) >= 0; count++) {
    if (count > MAX_FILES) throw new SiteProblem(`Send up to ${MAX_FILES} files at a time.`);
  }
}
