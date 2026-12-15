import { z } from 'zod';
import type { CurrentSession } from './session.ts';
import type { GroupId } from '../core/ids.ts';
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
