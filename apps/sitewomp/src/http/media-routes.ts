import type { OidcEnv } from '@wompland/oidc-client';
import type { OutboundFetch } from '@wompland/outbound';
import { Hono } from 'hono';

import type { Config } from '../config.ts';
import { readCitedPage } from '../content/cited-page.ts';
import type { MediaLibrary, Upload } from '../content/media.ts';
import type { Sites } from '../db/sites.ts';
import type { Media } from '../site-config.ts';
import type { Site } from '../site.ts';
import { mediaPath } from '../ui/admin.ts';
import { publishingPage, unreadablePage } from '../ui/collection.ts';
import { mediaPage, shownFile } from '../ui/media.ts';
import { BuildIsRunning } from '../content/content-files.ts';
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
  const { sites, media: library, fetchPage, config } = deps;
  const page = pageSender(config.signIn.issuer);
  const withSite = siteFinder(sites);
  const contentOf = siteContentReader(deps);
  /** One at a time, because each needs a lot of memory. */
  const uploading = new Turns();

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
      return page(c, mediaPage(shown, { media, files }));
    }),
  );

  routes.post(
    '/media',
    withMedia(async (c, { shown, site, media }) => {
      try {
        const added = await uploading.take(async () =>
          library.add(site, media, await uploadsIn(await c.req.formData()), authorOf(site)),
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
      return c.body(file.content as Uint8Array<ArrayBuffer>, 200, {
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

async function uploadsIn(form: FormData): Promise<Upload[]> {
  const files = form.getAll('file').filter((file) => typeof file !== 'string');
  return Promise.all(
    files.map(async (file) => ({
      name: file.name,
      content: new Uint8Array(await file.arrayBuffer()),
    })),
  );
}
