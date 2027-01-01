import type { Context } from 'hono';

import type { PinScope } from '../db/scope.ts';
import type { OwnerId } from '../owner.ts';
import type { Shelf } from '../pin.ts';

/** The environment of the pages where a person manages their pins. */
export interface ManageEnv {
  Variables: { owner: OwnerId };
}

export type ManageContext = Context<ManageEnv>;

/** Mounts routes that are the same for both shelves. */
export const SHELF_PATH = '/:shelf{pins|private}';

/** The shelf in the address. */
export const shelfIn = (c: ManageContext): Shelf =>
  c.req.param('shelf') === 'private' ? 'private' : 'pins';

/** The person's own pins on the shelf in the address. */
export const scopeIn = (c: ManageContext): Required<PinScope> => ({
  owner: c.var.owner,
  shelf: shelfIn(c),
});
