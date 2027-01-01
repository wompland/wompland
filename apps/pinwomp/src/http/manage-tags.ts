import { Hono } from 'hono';

import { TagProblem } from '../errors.ts';
import { formText } from '../form-text.ts';
import { splitTags } from '../pin.ts';
import { tagCloudPage } from '../ui/tag-cloud.ts';
import { mergeTagsPage, type MergeTagsForm } from '../ui/merge-tags.ts';
import type { AppDeps } from './app.ts';
import type { ManageContext, ManageEnv } from './manage-request.ts';

/** Shows the tags on a person's pins, and merges and renames them. */
export function manageTagRoutes({ store: { pins, tags } }: AppDeps): Hono<ManageEnv> {
  const mergePage = (c: ManageContext, form: MergeTagsForm) => {
    const known = tags.counts({ owner: c.var.owner });
    return mergeTagsPage(
      form,
      known.map(({ tag }) => tag),
    );
  };
  const routes = new Hono<ManageEnv>();

  routes.get('/', (c) => {
    const scope = { owner: c.var.owner, shelf: 'pins' } as const;
    const unreadOnly = c.req.query('show') === 'unread';
    const untagged = pins.count(scope, { untagged: true, show: unreadOnly ? 'unread' : 'all' });
    const counts = tags.counts(scope, { unreadOnly });
    return c.html(tagCloudPage({ counts, untagged, unreadOnly }));
  });
  routes.get('/merge', (c) => c.html(mergePage(c, { sources: '', target: '' })));
  routes.post('/merge', async (c) => {
    const body = await c.req.parseBody();
    const form = { sources: formText(body, 'sources'), target: formText(body, 'target') };
    try {
      tags.merge({ owner: c.var.owner }, splitTags(form.sources), form.target);
    } catch (error) {
      if (!(error instanceof TagProblem)) throw error;
      return c.html(mergePage(c, { ...form, problem: error.message }), 400);
    }
    return c.redirect('/tags', 303);
  });
  return routes;
}
