import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { Config } from '../config.ts';
import { fileNameFor } from '../content/collections.ts';
import { BuildIsRunning } from '../content/content-files.ts';
import { FIELD_TYPES } from '../content/fields.ts';
import { textOf } from '../content/post-kinds.ts';
import { oneLine } from '../content/one-line.ts';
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
import type { Sites } from '../db/sites.ts';
import type { FilePath } from '../file-path.ts';
import { CONFIG_FILE, parseSiteConfig, type Collection } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site } from '../site.ts';
import { settingsPath } from '../ui/admin.ts';
import { publishingPage, unreadablePage } from '../ui/collection.ts';
import {
  collectionSettingsPage,
  contentSettingsPage,
  siteSettingsPage,
  typedCollection,
  type TypedCollection,
} from '../ui/settings.ts';
import { lastText, textsOf } from './entry-form.ts';
import { pageSender, siteFinder, type PersonContext } from './own-site.ts';
import {
  authorOf,
  problemIn,
  siteContentReader,
  type SiteContent,
  type SiteContentDeps,
} from './site-content.ts';

export interface SettingsRoutesDeps extends SiteContentDeps {
  sites: Sites;
  config: Pick<Config, 'signIn'>;
}

/** `wompland.json` as it is written, so that a change keeps the order of its names. */
type ConfigJson = Record<string, unknown> & { collections?: Record<string, unknown> };

const OUTDATED = 'It was not saved, because the file changed after you opened it.';

/** Where a person changes the settings of a site, and what the admin edits. */
export function settingsRoutes(deps: SettingsRoutesDeps): Hono<OidcEnv> {
  const { sites, files } = deps;
  const page = pageSender(deps.config.signIn.issuer);
  const withSite = siteFinder(sites);
  const contentOf = siteContentReader(deps);

  type Handler = (
    c: PersonContext,
    asked: SiteContent & { site: Site },
  ) => Response | Promise<Response>;
  const withContent = (handle: Handler) =>
    withSite(async (c, site) => {
      try {
        return await handle(c, { ...(await contentOf(site)), site });
      } catch (error) {
        if (error instanceof BuildIsRunning) return page(c, publishingPage(site), 409);
        return page(c, unreadablePage(site, problemIn(error)), 409);
      }
    });

  const read = async (site: Site, path: string) => {
    const file = await files.read(site, path as FilePath);
    if (file !== undefined && file.text === undefined) {
      throw new SiteProblem(`${path} is not text, or it is too long to change here.`);
    }
    return { text: file?.text, version: file?.version };
  };

  const save = async (site: Site, path: string, content: string, seen: string) => {
    const { text, version } = await read(site, path);
    if (text === content) return;
    if ((version ?? '') !== seen) throw new SiteProblem(OUTDATED);
    const writes = [{ path: path as FilePath, content, version }];
    await files.save(site, { writes, deletions: [] }, authorOf(site));
  };

  const saveConfig = async (
    site: Site,
    form: FormData,
    change: (json: ConfigJson) => ConfigJson,
  ) => {
    const { text = '{}' } = await read(site, CONFIG_FILE);
    // Says what is wrong with one that has to be repaired first.
    parseSiteConfig(text);
    const content = asJson(change(JSON.parse(text) as ConfigJson));
    parseSiteConfig(content);
    await save(site, CONFIG_FILE, content, versionIn(form));
  };

  const showSite = async (c: PersonContext, asked: SiteContent & { site: Site }, why?: string) => {
    const { shown, site, config } = asked;
    if (config?.settings === undefined) {
      return page(c, siteSettingsPage({ shown, version: '', problem: why }, undefined));
    }
    const { text, version = '' } = await read(site, config.settings);
    try {
      const settings = parseSettings(text);
      const props = { shown, version, problem: why };
      return page(c, siteSettingsPage(props, settings), why === undefined ? 200 : 409);
    } catch (error) {
      return page(c, siteSettingsPage({ shown, version, problem: problemIn(error) }, {}), 409);
    }
  };

  const showContent = async (
    c: PersonContext,
    { shown, site, config }: SiteContent & { site: Site },
    typed?: { problem: string; text?: string },
  ) => {
    const { text = '', version = '' } = await read(site, CONFIG_FILE);
    const problem = typed?.problem ?? (config === undefined ? mistakeIn(text) : undefined);
    const body = contentSettingsPage({ shown, version, problem }, config, typed?.text ?? text);
    return page(c, body, problem === undefined ? 200 : 409);
  };

  const routes = new Hono<OidcEnv>().basePath('/sites/:name/settings');

  routes.get(
    '/',
    withContent((c, { site, config }) =>
      c.redirect(
        `${settingsPath(site.name)}/${config?.settings === undefined ? 'content' : 'site'}`,
      ),
    ),
  );

  routes.get(
    '/site',
    withContent((c, asked) => showSite(c, asked)),
  );

  routes.post(
    '/site',
    withContent(async (c, asked) => {
      const { site, config } = asked;
      if (config?.settings === undefined) return c.notFound();
      try {
        const form = await c.req.formData();
        const settings = parseSettings((await read(site, config.settings)).text);
        await save(site, config.settings, asJson(sentSettings(form, settings)), versionIn(form));
        return c.redirect(`${settingsPath(site.name)}/site`, 303);
      } catch (error) {
        return showSite(c, asked, problemIn(error));
      }
    }),
  );

  routes.get(
    '/content',
    withContent((c, asked) => showContent(c, asked)),
  );

  routes.post(
    '/content',
    withContent(async (c, asked) => {
      try {
        const form = await c.req.formData();
        await saveConfig(asked.site, form, (json) => sentConfig(form, json));
        return c.redirect(`${settingsPath(asked.site.name)}/content`, 303);
      } catch (error) {
        return showContent(c, asked, { problem: problemIn(error) });
      }
    }),
  );

  routes.post(
    '/content/text',
    withContent(async (c, asked) => {
      const form = await c.req.formData();
      const text = (lastText(form, 'text') ?? '').replace(/\r\n?/g, '\n');
      try {
        parseSiteConfig(text);
        await save(asked.site, CONFIG_FILE, text, versionIn(form));
        return c.redirect(`${settingsPath(asked.site.name)}/content`, 303);
      } catch (error) {
        return showContent(c, asked, { problem: problemIn(error), text });
      }
    }),
  );

  const showCollection = async (
    c: PersonContext,
    { shown, site }: SiteContent & { site: Site },
    typed: TypedCollection,
    { saved, problem }: { saved?: string | undefined; problem?: string } = {},
  ) => {
    const { version = '' } = await read(site, CONFIG_FILE);
    const body = collectionSettingsPage({ shown, version, problem }, typed, saved);
    return page(c, body, problem === undefined ? 200 : 409);
  };

  const saveCollection = (isNew: boolean) =>
    withContent(async (c, asked) => {
      const { site, shown } = asked;
      const form = await c.req.formData();
      const saved = isNew ? undefined : (c.req.param('collection') ?? '');
      if (saved !== undefined && !Object.hasOwn(shown.collections, saved)) return c.notFound();
      const typed = sentCollection(form, saved);
      try {
        if (typed.name === '') throw new SiteProblem('Give the collection a name.');
        if (isNew && Object.hasOwn(shown.collections, typed.name)) {
          throw new SiteProblem(`There is already a collection ${typed.name}.`);
        }
        await saveConfig(site, form, (json) => ({
          ...json,
          collections: { ...json.collections, [typed.name]: writtenCollection(typed) },
        }));
        return c.redirect(`${settingsPath(site.name)}/content`, 303);
      } catch (error) {
        return showCollection(c, asked, typed, { saved, problem: problemIn(error) });
      }
    });

  routes.get(
    '/content/new-collection',
    withContent((c, asked) =>
      showCollection(c, asked, { name: '', label: '', type: 'custom', folder: '', fields: [] }),
    ),
  );
  routes.post('/content/new-collection', saveCollection(true));

  routes.get(
    '/content/collections/:collection',
    withContent((c, asked) => {
      const name = c.req.param('collection') ?? '';
      const all = asked.shown.collections;
      const collection = Object.hasOwn(all, name) ? all[name] : undefined;
      if (collection === undefined) return c.notFound();
      return showCollection(c, asked, typedCollection(name, collection), { saved: name });
    }),
  );
  routes.post('/content/collections/:collection', saveCollection(false));

  routes.post(
    '/content/collections/:collection/remove',
    withContent(async (c, asked) => {
      const name = c.req.param('collection') ?? '';
      try {
        const form = await c.req.formData();
        await saveConfig(asked.site, form, (json) => {
          const { [name]: _, ...collections } = json.collections ?? {};
          return { ...json, collections };
        });
        return c.redirect(`${settingsPath(asked.site.name)}/content`, 303);
      } catch (error) {
        return showContent(c, asked, { problem: problemIn(error) });
      }
    }),
  );

  return routes;
}

const asJson = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
const versionIn = (form: FormData) => lastText(form, 'version') ?? '';

function mistakeIn(text: string): string | undefined {
  try {
    parseSiteConfig(text);
    return undefined;
  } catch (error) {
    return problemIn(error);
  }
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

function sentCollection(form: FormData, saved: string | undefined): TypedCollection {
  const text = (name: string) => oneLine(lastText(form, name) ?? '');
  const part = (key: string) => textsOf(form, `field.${key}`).map(oneLine);
  const [names, labels, types, options, hints] = [
    part('name'),
    part('label'),
    part('type'),
    textsOf(form, 'field.options'),
    part('hint'),
  ];
  const label = text('label');
  return {
    // Only plain letters, because the name is in addresses and in the file.
    name: saved ?? fileNameFor(label).replace(/[^\w-]/g, ''),
    label,
    type: (['posts', 'pages', 'wiki'] as const).find((type) => type === text('type')) ?? 'custom',
    folder: text('folder').replace(/^\/+|\/+$/g, ''),
    fields: names
      .map((name, index) => ({
        name,
        label: labels[index] ?? '',
        type: FIELD_TYPES.find((type) => type === types[index]) ?? 'text',
        options: options[index] ?? '',
        hint: hints[index] ?? '',
      }))
      .filter(({ name }) => name !== ''),
  };
}

/** As short as it can be, because people read the file too. */
function writtenCollection(typed: TypedCollection): object {
  const { label, type, folder } = typed;
  const fields = typed.fields.map((field) => {
    const options = field.options
      .split('\n')
      .map((option) => option.trim())
      .filter(Boolean);
    const details = {
      ...(field.label !== '' && { label: field.label }),
      ...(field.hint !== '' && { hint: field.hint }),
      ...(options.length > 0 && { options }),
    };
    const isPlain = Object.keys(details).length === 0;
    return [field.name, isPlain ? field.type : { type: field.type, ...details }];
  });
  return {
    ...(type !== 'custom' && { type: type satisfies Collection['type'] }),
    folder,
    ...(label !== '' && { label }),
    ...(fields.length > 0 && { fields: Object.fromEntries(fields) as object }),
  };
}
