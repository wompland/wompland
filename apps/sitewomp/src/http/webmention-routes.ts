import type { OidcClient, OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { Config } from '../config.ts';
import { BuildIsRunning } from '../content/content-files.ts';
import { settingAt } from '../content/site-settings.ts';
import type { Sites } from '../db/sites.ts';
import type { WebmentionNews } from '../db/webmention-news.ts';
import type { Site } from '../site.ts';
import { webmentionsPath } from '../ui/admin.ts';
import { publishingPage, unreadablePage } from '../ui/collection.ts';
import { webmentionsPage, WEBMENTION_VIEWS, type WebmentionView } from '../ui/webmentions.ts';
import {
  commentsFolder,
  type CommentFiles,
  type CommentPlace,
} from '../webmentions/comment-files.ts';
import { ENDPOINT_SETTING, type Moderation } from '../webmentions/moderation.ts';
import { formText } from './form-text.ts';
import { pageSender, siteFinder, type PersonContext } from './own-site.ts';
import {
  authorOf,
  problemIn,
  siteContentReader,
  type SiteContent,
  type SiteContentDeps,
} from './site-content.ts';

export interface WebmentionRoutesDeps extends SiteContentDeps {
  sites: Sites;
  comments: CommentFiles;
  moderation: Moderation;
  news: WebmentionNews;
  signIn: Pick<OidcClient, 'connectsWomps'>;
  config: Pick<Config, 'signIn'>;
}

interface Asked extends SiteContent, CommentPlace {
  site: Site;
  /** The file with the settings of the site. Only 11ty-mdweb has one, and only that shows webmentions. */
  settingsFile: string;
}
type Handler = (c: PersonContext, asked: Asked) => Response | Promise<Response>;

/** Where a person decides which webmentions show on their site. */
export function webmentionRoutes(deps: WebmentionRoutesDeps): Hono<OidcEnv> {
  const { sites, inbox, comments, moderation, news, signIn, config } = deps;
  const page = pageSender(config.signIn.issuer);
  const withSite = siteFinder(sites);
  const contentOf = siteContentReader(deps);

  const withPlace = (handle: Handler) =>
    withSite(async (c, site) => {
      try {
        const content = await contentOf(site);
        const settingsFile = content.config?.settings;
        if (settingsFile === undefined) return c.notFound();
        const folder = commentsFolder(settingsFile);
        return await handle(c, { ...content, site, settingsFile, folder });
      } catch (error) {
        if (error instanceof BuildIsRunning) return page(c, publishingPage(site), 409);
        return page(c, unreadablePage(site, problemIn(error)), 409);
      }
    });

  const show = async (c: PersonContext, asked: Asked, problem?: string) => {
    const { site, shown, settings, timeZone } = asked;
    const view = WEBMENTION_VIEWS.find((one) => one === c.req.query('view')) ?? 'waiting';
    const { webmentions: onSite, problems } = await comments.all(asked);
    const lists: Record<WebmentionView, typeof onSite> = {
      waiting: inbox.list(site.name, 'waiting'),
      shown: onSite.toSorted((a, b) => b.submitted.localeCompare(a.submitted)),
      rejected: inbox.list(site.name, 'rejected'),
    };
    const body = webmentionsPage(shown, {
      view,
      lists,
      problems: problem === undefined ? problems : [problem, ...problems],
      timeZone,
      isOpen: inbox.isOpen(site.name),
      endpoint: moderation.endpointOf(site),
      namedEndpoint: settingAt(settings, ENDPOINT_SETTING),
      blockedDomains: inbox.blockedDomains(site.name),
      mail: signIn.connectsWomps ? news.stateOf(site.name) : undefined,
    });
    return page(c, body, problem === undefined ? 200 : 409);
  };

  /** Shows the list again after what the person did, or why it was not done. */
  const doing = (work: (c: PersonContext, asked: Asked) => Promise<void> | void) =>
    withPlace(async (c, asked) => {
      try {
        await work(c, asked);
      } catch (error) {
        if (error instanceof BuildIsRunning) throw error;
        return show(c, asked, problemIn(error));
      }
      const view = c.req.query('view');
      const query = view === undefined ? '' : `?view=${encodeURIComponent(view)}`;
      return c.redirect(`${webmentionsPath(asked.site.name)}${query}`, 303);
    });
  const idIn = (c: PersonContext) => c.req.param('id') ?? '';

  const routes = new Hono<OidcEnv>().basePath('/sites/:name/webmentions');
  routes.get(
    '/',
    withPlace((c, asked) => show(c, asked)),
  );
  routes.post(
    '/start',
    doing((_, { site, settingsFile }) => moderation.start(site, settingsFile, authorOf(site))),
  );
  routes.post(
    '/stop',
    doing((_, { site, settingsFile }) => moderation.stop(site, settingsFile, authorOf(site))),
  );
  routes.post(
    '/mail-on',
    doing((_, { site }) => news.turnOn(site.name)),
  );
  routes.post(
    '/mail-off',
    doing((_, { site }) => news.turnOff(site.name)),
  );
  routes.post(
    '/unblock',
    doing(async (c, { site }) => inbox.unblock(site.name, await formText(c, 'domain'))),
  );
  routes.post(
    '/:id/approve',
    doing(async (c, asked) =>
      moderation.approve(asked, idIn(c), await formText(c, 'version'), authorOf(asked.site)),
    ),
  );
  routes.post(
    '/:id/reject',
    doing((c, { site }) => moderation.reject(site, idIn(c))),
  );
  routes.post(
    '/:id/block',
    doing((c, { site }) => moderation.block(site, idIn(c))),
  );
  routes.post(
    '/:id/take-down',
    doing(async (c, asked) =>
      moderation.takeDown(asked, await formText(c, 'permalink'), idIn(c), authorOf(asked.site)),
    ),
  );
  return routes;
}
