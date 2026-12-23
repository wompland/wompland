import type { OidcEnv, PersonCaller, SignedInUser } from '@wompland/oidc-client';
import type { Context, MiddlewareHandler } from 'hono';

import { ANYONE, type Store, type Viewer } from '../db/store.ts';
import { LOCAL_OWNER, ownerId, type OwnerId } from '../owner.ts';
import type { AppDeps } from './app.ts';

/** Set on a request whose answer only the person asking may see. */
const FOR_ONE_PERSON = 'forOnePerson';

/** Something a viewer may see. */
export interface Seen<T> {
  shown: T;
  /** The person who sees it, when not everyone may. */
  viewer: Viewer;
}

/**
 * Looks for something with `find`, first as anyone and then as the person who asks, so what
 * is public answers everyone alike. Undefined means both that it does not exist and that this
 * person may not see it. It takes the same steps for both, to answer both in the same time.
 */
export async function seenBy<T>(
  c: Context,
  deps: Pick<AppDeps, 'store' | 'signIn'>,
  find: (viewer: Viewer) => T | undefined,
): Promise<Seen<T> | undefined> {
  const open = find(ANYONE);
  if (open !== undefined) return { shown: open, viewer: ANYONE };
  const viewer = await personAsking(c, deps);
  const own = viewer === undefined ? undefined : find(viewer);
  if (own === undefined) return undefined;
  c.set(FOR_ONE_PERSON, true);
  return { shown: own, viewer };
}

/**
 * Keeps what `seenBy` found for one person with that person: nothing in between may store the
 * answer, nor may a page of another site read it. A route that sets a `private` caching of its
 * own keeps it.
 */
export const privateAnswers: MiddlewareHandler = async (c, next) => {
  await next();
  if (c.get(FOR_ONE_PERSON) !== true) return;
  c.header('Access-Control-Allow-Origin', undefined);
  if (!c.res.headers.get('Cache-Control')?.startsWith('private')) {
    c.header('Cache-Control', 'private, no-store');
  }
};

/** The person a womp's token is for, or else the one signed in to RiverWomp in this browser. */
async function personAsking(
  c: Context,
  { store, signIn }: Pick<AppDeps, 'store' | 'signIn'>,
): Promise<Viewer> {
  const caller = c.get('caller') as PersonCaller | undefined;
  if (caller !== undefined) return ownerId(caller.sub);
  if (signIn === undefined) return LOCAL_OWNER;
  // `requireUser` alone would send anyone else to sign in.
  if (!(await signIn.signedIn(c))) return undefined;
  await signIn.requireUser(c as Context<OidcEnv, string>, () => Promise.resolve());
  const user = c.get('user') as SignedInUser | undefined;
  return user && signedInOwner(store, user);
}

/** Who is asking. Their username comes along with each request, which is how renames reach RiverWomp. */
export function signedInOwner(store: Store, user: SignedInUser): OwnerId {
  const owner = ownerId(user.sub);
  if (user.username !== undefined) {
    store.usernames.recordUsername(owner, user.username, user.confirmedAt);
  }
  return owner;
}
