import type { Context } from 'hono';

import { ListFullError, type List, type ListRepository } from '../db/lists.ts';
import { ConflictError } from '../errors.ts';
import { BlankTitleError } from '../list-editor.ts';
import type { OwnerId } from '../owner.ts';
import { cleanTitle } from '../subscription.ts';
import type { TitleForm } from '../ui/title-field.ts';

/** The environment of the pages where a person manages their lists. */
export interface ManageEnv {
  Variables: { owner: OwnerId };
}

export type ManageContext = Context<ManageEnv>;

/** The list in the address, which has to be the person's own. */
export function ownList(c: ManageContext, lists: ListRepository): List {
  return lists.getOwned(c.var.owner, c.req.param('id') ?? '');
}

/** A field that is missing, repeated or a file reads as blank. */
export function text(form: Record<string, unknown>, name: string): string {
  const value = form[name];
  return typeof value === 'string' ? value : '';
}

/** The folder a form names, where blank is none. */
export function chosenFolder(form: Record<string, unknown>): { id: string } | undefined {
  const id = text(form, 'folder');
  return id === '' ? undefined : { id };
}

/** Saves the title in the form with `save`, or else shows it again with what is wrong. */
export async function submitTitle(
  c: Context,
  list: List,
  save: (title: string) => void,
  again: (form: TitleForm, status: 400 | 409) => Response | Promise<Response>,
): Promise<Response> {
  const title = cleanTitle(text(await c.req.parseBody(), 'title'));
  try {
    save(title);
  } catch (error) {
    if (error instanceof BlankTitleError) return again({ title, error: error.message }, 400);
    if (!(error instanceof ConflictError || error instanceof ListFullError)) throw error;
    return again({ title, error: error.message }, 409);
  }
  return c.redirect(`/lists/${list.id}`, 303);
}
