import { Hono } from 'hono';

import { AlreadyPinnedError } from '../errors.ts';
import { parsePinQuery, pinQueryString } from '../pin-query.ts';
import { checkPin, pinnableUrl, shelfOf, type Pin, type PinDraft } from '../pin.ts';
import { prefilledValues, readPinForm, valuesOf, type PinFormValues } from '../pin-form.ts';
import { deletePinPage, editPinPage, newPinPage, type PinFormProps } from '../ui/pin-form.ts';
import { pinListPage } from '../ui/pin-list.ts';
import type { AppDeps } from './app.ts';
import { scopeIn, shelfIn, type ManageContext, type ManageEnv } from './manage-request.ts';
import { leaveNotice, takeNotice } from './notice.ts';

type PinForm = Omit<PinFormProps, 'shelf' | 'knownTags'>;

/** Lists the pins on a shelf, and adds, changes and deletes them. */
export function managePinRoutes({ store }: AppDeps): Hono<ManageEnv> {
  const { pins, tags } = store;
  const pinIn = (c: ManageContext) => pins.get(scopeIn(c), c.req.param('id') ?? '');
  const formOn = (c: ManageContext, form: PinForm): PinFormProps => {
    const { owner, shelf } = scopeIn(c);
    // Private pins stay out of sight on the other shelf, and so do their tags.
    const known = tags.counts(shelf === 'private' ? { owner } : { owner, shelf });
    return { ...form, shelf, knownTags: known.map(({ tag }) => tag) };
  };
  const routes = new Hono<ManageEnv>();

  routes.get('/', (c) => {
    const scope = scopeIn(c);
    const asked = parsePinQuery(c.req.query());
    const found = pins.page(scope, asked);
    const query = { ...asked, page: found.page };
    const matchingTags = tags.matching(scope, query.search ?? '');
    const notice = takeNotice(c);
    return c.html(pinListPage({ shelf: scope.shelf, query, found, matchingTags, notice }));
  });

  routes.get('/new', (c) => {
    const values = prefilledValues(c.req.query(), shelfIn(c));
    const url = pinnableUrl(values.url);
    const existing = url && pins.findByUrl(c.var.owner, url);
    if (existing !== undefined) return c.redirect(`/${shelfOf(existing)}/${existing.id}/edit`);
    return c.html(newPinPage(formOn(c, { values, errors: {} })));
  });
  routes.post('/', (c) =>
    submitPin(c, {
      save: (draft) => pins.create(c.var.owner, draft),
      again: (form) => newPinPage(formOn(c, form)),
    }),
  );

  routes.get('/:id/edit', (c) => {
    const pin = pinIn(c);
    return c.html(
      editPinPage(formOn(c, { values: valuesOf(pin), errors: {} }), pin.id, listQuery(c)),
    );
  });
  routes.post('/:id/edit', (c) => {
    const { id } = pinIn(c);
    return submitPin(c, {
      save: (draft) => pins.update(scopeIn(c), id, draft),
      again: (form) => editPinPage(formOn(c, form), id, listQuery(c)),
    });
  });

  routes.post('/:id/read', (c) => {
    const pin = pinIn(c);
    pins.update(scopeIn(c), pin.id, { ...pin, readLater: false });
    leaveNotice(c, 'read');
    return c.redirect(listAddress(c), 303);
  });

  routes.get('/:id/delete', (c) => c.html(deletePinPage(pinIn(c), listQuery(c))));
  routes.post('/:id/delete', (c) => {
    pins.delete(scopeIn(c), pinIn(c).id);
    leaveNotice(c, 'deleted');
    return c.redirect(listAddress(c), 303);
  });
  return routes;
}

interface Submission {
  save: (draft: PinDraft) => Pin;
  /** The form with what is wrong. */
  again: (form: PinForm) => ReturnType<typeof newPinPage>;
}

/** Saves the pin in the form and shows its shelf, or else shows the form again. */
async function submitPin(c: ManageContext, { save, again }: Submission): Promise<Response> {
  const { values, fields } = readPinForm(await c.req.parseBody());
  const checked = checkPin(fields);
  if (checked.kind === 'invalid') return c.html(again({ values, errors: checked.errors }), 400);
  try {
    const shelf = shelfOf(save(checked.draft));
    leaveNotice(c, 'saved');
    return c.redirect(shelf === shelfIn(c) ? listAddress(c) : `/${shelf}`, 303);
  } catch (error) {
    if (!(error instanceof AlreadyPinnedError)) throw error;
    return c.html(again(alreadyPinned(values, error.pin)), 409);
  }
}

const alreadyPinned = (values: PinFormValues, existing: Pin): PinForm => ({
  values,
  errors: { url: 'You already saved this address.' },
  existing,
});

/** What the list showed that a person came from, which every address on it carries along. */
const listQuery = (c: ManageContext): string => pinQueryString(parsePinQuery(c.req.query()));

const listAddress = (c: ManageContext): string => `/${shelfIn(c)}${listQuery(c)}`;
