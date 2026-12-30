import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { oneLine } from '../content/one-line.ts';
import { textOf } from '../content/post-kinds.ts';
import {
  isEditable,
  linksIn,
  parseSettings,
  SETTING_GROUPS,
  settingAt,
  withSetting,
  type Setting,
  type SiteSettings,
} from '../content/site-settings.ts';
import { settingsPath } from '../ui/admin.ts';
import { lastText, textsOf } from './entry-form.ts';
import { contentFinder } from './own-content.ts';
import { asJson, SettingsFiles, versionIn } from './settings-files.ts';
import { SettingsPages } from './settings-pages.ts';
import type { SettingsRoutesDeps } from './settings-routes.ts';
import { problemIn } from './site-content.ts';

/** The settings that the site itself reads, such as its title. */
export function settingsSiteRoutes(deps: SettingsRoutesDeps): Hono<OidcEnv> {
  const files = new SettingsFiles(deps.files);
  const pages = new SettingsPages(deps);
  const withContent = contentFinder(deps);
  const routes = new Hono<OidcEnv>();

  routes.get(
    '/',
    withContent((c, asked) => pages.showSite(c, asked)),
  );

  routes.post(
    '/',
    withContent(async (c, asked) => {
      const { site, config } = asked;
      if (config?.settings === undefined) return c.notFound();
      try {
        const form = await c.req.formData();
        const settings = parseSettings((await files.read(site, config.settings)).text);
        await files.save(
          site,
          config.settings,
          asJson(sentSettings(form, settings)),
          versionIn(form),
        );
        return c.redirect(`${settingsPath(site.name)}/site`, 303);
      } catch (error) {
        return pages.showSite(c, asked, problemIn(error));
      }
    }),
  );

  return routes;
}

function sentSettings(form: FormData, settings: SiteSettings): SiteSettings {
  return SETTING_GROUPS.flatMap((group) => group.settings).reduce((changed, setting) => {
    const current = settingAt(settings, setting.path);
    const value = sentSetting(form, setting, current);
    return withSetting(changed, setting.path, value);
  }, settings);
}

function sentSetting(form: FormData, setting: Setting, current: unknown): unknown {
  const { type, path, isOnByItself = false } = setting;
  const name = `set-${path}`;
  if (!isEditable(setting, current)) return current;
  if (type === 'links') return form.has(`${name}.url`) ? sentLinks(form, name, current) : current;
  const text = lastText(form, name)?.replace(/\r\n?/g, '\n').trim();
  if (text === undefined) return current;
  if (type === 'switch') {
    const isOn = text === 'on';
    return typeof current !== 'boolean' && isOn === isOnByItself ? current : isOn;
  }
  if (type === 'number') {
    const isNumber = text !== '' && Number.isFinite(Number(text));
    return isNumber ? Number(text) : undefined;
  }
  if (text === textOf(current).trim()) return current;
  // Some of them say with an empty text that they are off.
  if (text === '') return typeof current === 'string' ? '' : undefined;
  return type === 'long-text' ? text : oneLine(text);
}

function sentLinks(form: FormData, name: string, current: unknown): unknown {
  const part = (key: string) => textsOf(form, `${name}.${key}`).map((value) => value.trim());
  const [labels, urls, froms] = [part('label'), part('url'), part('from')];
  const links = urls
    .map((url, index) => ({ label: labels[index] ?? '', url, from: froms[index] ?? '' }))
    .filter(({ label, url }) => label !== '' || url !== '');
  const shown = linksIn(current).map((link, index) => ({ ...link, from: String(index) }));
  if (JSON.stringify(links) === JSON.stringify(shown)) return current;
  const before = Array.isArray(current) ? (current as object[]) : [];
  // A link can say more than the form shows, such as `rel`.
  return links.map(({ from, ...link }) => ({ ...(from !== '' && before[Number(from)]), ...link }));
}
