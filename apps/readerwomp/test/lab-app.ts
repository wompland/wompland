import { headerSignIn } from '@wompland/oidc-client/testing';
import { AppAccess } from '../src/app-access.ts';
import type { Store } from '../src/db/store.ts';
import { FeedIcons } from '../src/feed-icons.ts';
import { Following } from '../src/following.ts';
import { createApp, type SignIn } from '../src/http/app.ts';
import { ListEditing } from '../src/list-editing.ts';
import { OpmlLists } from '../src/opml-lists.ts';
import { Rivers } from '../src/rivers.ts';
import type { Syncs } from '../src/syncs.ts';
import type { Clock } from '../src/time.ts';
import type { FakeRiverWomp } from './fake-river-womp.ts';
import { type FakeOpmlWomp } from './support.ts';

export const APP_URL = 'https://reader.example';
export const RIVERWOMP_URL = 'https://river.example';

export interface LabParts {
  store: Store;
  opmlWomp: FakeOpmlWomp;
  riverWomp: FakeRiverWomp;
  syncs: Syncs;
  clock: Clock;
  signIn?: SignIn;
}

/** Everything ReaderWomp serves. The `x-address` header says where a request comes from. */
export function labApp({
  store,
  opmlWomp,
  riverWomp,
  syncs,
  clock,
  signIn = headerSignIn,
}: LabParts) {
  const opmlLists = new OpmlLists(opmlWomp);
  const rivers = new Rivers(riverWomp);
  const riverWompUrl = RIVERWOMP_URL;
  return createApp({
    store,
    config: {
      signIn: { issuer: 'https://auth.example', clientId: 'reader', appUrl: APP_URL },
      opmlWompUrl: 'https://opml.example',
      riverWompUrl,
    },
    signIn,
    opmlLists,
    following: new Following({ store, opmlLists, rivers, riverWompUrl, clock }),
    syncs,
    icons: new FeedIcons(rivers, clock),
    access: new AppAccess({ store, askAgain: (person) => syncs.sync(person), clock }),
    editing: new ListEditing({ store, opmlLists, syncs, newPostsWaitMs: 500 }),
    addressOf: (c) => c.req.header('x-address') ?? 'home',
    clock,
  });
}
