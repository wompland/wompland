import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { CONFIG_FILE, parseSiteConfig } from '../site-config.ts';
import { settingsPath } from '../ui/admin.ts';
import { lastText } from './entry-form.ts';
import { contentFinder } from './own-content.ts';
import { SettingsFiles, versionIn, type ConfigJson } from './settings-files.ts';
import { SettingsPages } from './settings-pages.ts';
import type { SettingsRoutesDeps } from './settings-routes.ts';
import { problemIn } from './site-content.ts';

/** How the site is built and what the admin edits, as a form or as the text of the config. */
export function settingsContentRoutes(deps: SettingsRoutesDeps): Hono<OidcEnv> {
  const files = new SettingsFiles(deps.files);
  const pages = new SettingsPages(deps);
  const withContent = contentFinder(deps);
  const routes = new Hono<OidcEnv>();

  routes.get(
    '/',
    withContent((c, asked) => pages.showContent(c, asked)),
  );

  routes.post(
    '/',
    withContent(async (c, asked) => {
      try {
        const form = await c.req.formData();
        await files.saveConfig(asked.site, form, (json) => sentConfig(form, json));
        return c.redirect(`${settingsPath(asked.site.name)}/content`, 303);
      } catch (error) {
        return pages.showContent(c, asked, { problem: problemIn(error) });
      }
    }),
  );

  routes.post(
    '/text',
    withContent(async (c, asked) => {
      const form = await c.req.formData();
      const text = (lastText(form, 'text') ?? '').replace(/\r\n?/g, '\n');
      try {
        parseSiteConfig(text);
        await files.save(asked.site, CONFIG_FILE, text, versionIn(form));
        return c.redirect(`${settingsPath(asked.site.name)}/content`, 303);
      } catch (error) {
        return pages.showContent(c, asked, { problem: problemIn(error), text });
      }
    }),
  );

  return routes;
}

function sentConfig(form: FormData, json: ConfigJson): ConfigJson {
  const text = (name: string) => (lastText(form, name) ?? '').trim();
  const { editor: _, media: __, settings: ___, collections, ...others } = json;
  const media = {
    folder: text('media.folder').replace(/\/+$/, ''),
    address: text('media.address'),
  };
  return {
    ...others,
    build: text('build'),
    output: text('output'),
    editor: text('editor'),
    ...(media.folder !== '' || media.address !== '' ? { media } : {}),
    ...(text('settings') === '' ? {} : { settings: text('settings') }),
    ...(collections === undefined ? {} : { collections }),
  };
}
