import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { fileNameFor } from '../content/collections.ts';
import { FIELD_TYPES } from '../content/fields.ts';
import { oneLine } from '../content/one-line.ts';
import type { Collection } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import { settingsPath } from '../ui/admin.ts';
import { typedCollection, type TypedCollection } from '../ui/settings.ts';
import { lastText, textsOf } from './entry-form.ts';
import { contentFinder } from './own-content.ts';
import { SettingsFiles } from './settings-files.ts';
import { SettingsPages } from './settings-pages.ts';
import type { SettingsRoutesDeps } from './settings-routes.ts';
import { problemIn } from './site-content.ts';

/** Adds, changes and removes the collections that the admin edits. */
export function settingsCollectionRoutes(deps: SettingsRoutesDeps): Hono<OidcEnv> {
  const files = new SettingsFiles(deps.files);
  const pages = new SettingsPages(deps);
  const withContent = contentFinder(deps);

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
        await files.saveConfig(site, form, (json) => ({
          ...json,
          collections: { ...json.collections, [typed.name]: writtenCollection(typed) },
        }));
        return c.redirect(`${settingsPath(site.name)}/content`, 303);
      } catch (error) {
        return pages.showCollection(c, asked, typed, { saved, problem: problemIn(error) });
      }
    });

  const routes = new Hono<OidcEnv>();

  routes.get(
    '/new-collection',
    withContent((c, asked) =>
      pages.showCollection(c, asked, {
        name: '',
        label: '',
        type: 'custom',
        folder: '',
        fields: [],
      }),
    ),
  );
  routes.post('/new-collection', saveCollection(true));

  routes.get(
    '/collections/:collection',
    withContent((c, asked) => {
      const name = c.req.param('collection') ?? '';
      const all = asked.shown.collections;
      const collection = Object.hasOwn(all, name) ? all[name] : undefined;
      if (collection === undefined) return c.notFound();
      return pages.showCollection(c, asked, typedCollection(name, collection), { saved: name });
    }),
  );
  routes.post('/collections/:collection', saveCollection(false));

  routes.post(
    '/collections/:collection/remove',
    withContent(async (c, asked) => {
      const name = c.req.param('collection') ?? '';
      try {
        const form = await c.req.formData();
        await files.saveConfig(asked.site, form, (json) => {
          const { [name]: _, ...collections } = json.collections ?? {};
          return { ...json, collections };
        });
        return c.redirect(`${settingsPath(asked.site.name)}/content`, 303);
      } catch (error) {
        return pages.showContent(c, asked, { problem: problemIn(error) });
      }
    }),
  );

  return routes;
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
