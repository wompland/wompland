import { Hono } from 'hono';

import { TagProblem } from '../errors.ts';
import { formText } from '../form-text.ts';
import { splitTags } from '../pin.ts';
import { tagCloudPage } from '../ui/tag-cloud.ts';
import { mergeTagsPage, reviewMergePage, type MergeTagsForm } from '../ui/merge-tags.ts';
import type { AppDeps } from './app.ts';
import type { ManageContext, ManageEnv } from './manage-request.ts';
import { leaveNotice, takeNotice } from './notice.ts';

/** Shows the tags on a person's pins, and merges and renames them. */
export function manageTagRoutes({ store: { pins, tags } }: AppDeps): Hono<ManageEnv> {
  const mergePage = (c: ManageContext, form: MergeTagsForm) => {
    const known = tags.counts({ owner: c.var.owner });
    return mergeTagsPage(
      form,
      known.map(({ tag }) => tag),
    );
  };
  /** Shows the form again when the tags in it cannot be merged. */
  const orExplain = async (
    c: ManageContext,
    form: MergeTagsForm,
    answer: () => Response | Promise<Response>,
  ) => {
    try {
      return await answer();
    } catch (error) {
      if (!(error instanceof TagProblem)) throw error;
      return c.html(mergePage(c, { ...form, problem: error }), 400);
    }
  };
  const routes = new Hono<ManageEnv>();

  routes.get('/', (c) => {
    const scope = { owner: c.var.owner, shelf: 'pins' } as const;
    const unreadOnly = c.req.query('show') === 'unread';
    const untagged = pins.count(scope, { untagged: true, show: unreadOnly ? 'unread' : 'all' });
    const counts = tags.counts(scope, { unreadOnly });
    return c.html(tagCloudPage({ counts, untagged, unreadOnly, notice: takeNotice(c) }));
  });
  routes.get('/merge', (c) => c.html(mergePage(c, mergeForm(c.req.query()))));
  routes.get('/merge/review', (c) => {
    const form = mergeForm(c.req.query());
    return orExplain(c, form, () => {
      const merge = tags.planMerge({ owner: c.var.owner }, splitTags(form.sources), form.target);
      return c.html(reviewMergePage(merge));
    });
  });
  routes.post('/merge', async (c) => {
    const form = mergeForm(await c.req.parseBody());
    return orExplain(c, form, () => {
      tags.merge({ owner: c.var.owner }, splitTags(form.sources), form.target);
      leaveNotice(c, 'merged');
      return c.redirect('/tags', 303);
    });
  });
  return routes;
}

const mergeForm = (fields: Record<string, unknown>): MergeTagsForm => ({
  sources: formText(fields, 'sources'),
  target: formText(fields, 'target'),
});
