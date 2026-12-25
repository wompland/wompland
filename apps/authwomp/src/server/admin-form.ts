import { z } from 'zod';
import type { AppAccess } from '../core/access.ts';
import { isAgent } from '../core/agent.ts';
import { isSameName } from '../core/client-document.ts';
import type { Client } from '../core/client.ts';
import { InvalidClientError } from '../core/client.ts';
import type { GroupId } from '../core/ids.ts';
import type { CurrentSession } from './session.ts';
import type { Store } from './store/store.ts';

/** The environment of the admin pages, whose session is always an admin's. */
export interface AdminEnv {
  Variables: { session: CurrentSession };
}

/** Checkboxes named alike arrive as nothing, one string or a list. */
export const checkboxValues = z
  .union([z.string(), z.array(z.string())])
  .default([])
  .transform((value) => (typeof value === 'string' ? [value] : value));

/** Drops ids of groups that were deleted while the form was open. */
export function knownGroups(store: Store, ids: string[]): GroupId[] {
  return store.groups
    .list()
    .map((group) => group.id)
    .filter((id) => ids.includes(id));
}

/** The fields that say who may use an app. */
export const accessFields = {
  access: z.enum(['everyone', 'groups']).default('groups'),
  groups: checkboxValues,
};

/** The checkbox that makes an app part of WompLand. */
export const partOfWompLandField = { part_of_wompland: z.literal('on').optional() };

export function parseAccess(
  store: Store,
  form: { access: AppAccess['kind']; groups: string[] },
): AppAccess {
  if (form.access === 'everyone') return { kind: 'everyone' };
  return { kind: 'groups', groupIds: knownGroups(store, form.groups) };
}

/** Throws an InvalidClientError when the app cannot have the name. */
export function parseClientName(name: string): string {
  if (name === '' || name.length > 80) throw new InvalidClientError('Give the app a name.');
  return name;
}

/**
 * People trust an app by its name, so no app can take the name of another. An agent does not keep
 * a name from an app, because anyone can publish an agent.
 */
export function assertNameIsFree(store: Store, name: string, client?: Client): void {
  if (name === client?.name) return;
  const holder = store.clients
    .list()
    .find((other) => !isAgent(other) && isSameName(other.name, name));
  if (holder !== undefined && holder.id !== client?.id) {
    throw new InvalidClientError(`Another app is named ${holder.name}.`);
  }
}
