import type { Store } from '../db/store.ts';
import type { PersonId } from '../person.ts';
import { subscriptionsOf } from '../subscriptions.ts';
import type { SyncStatusProps } from '../ui/sync-status.ts';

/** What the pages say about the posts of someone who has a river. */
export function syncStatusOf(store: Store, person: PersonId): SyncStatusProps {
  return {
    state: store.syncs.state(person),
    subscriptions: subscriptionsOf(store, person),
    riverListError: store.syncs.river(person)?.error ?? null,
    now: new Date(),
  };
}
