import type { Grant } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';

import type { Store } from './db/store.ts';
import { isHiddenFrom, type OpmlLists } from './opml-lists.ts';
import type { PersonId } from './person.ts';
import { RiverError, type Rivers } from './rivers.ts';
import type { Clock } from './time.ts';

export interface FollowingDeps {
  store: Pick<Store, 'setups'>;
  opmlLists: Pick<OpmlLists, 'get' | 'share'>;
  rivers: Pick<Rivers, 'follow' | 'remove'>;
  /** RiverWomp's origin, which is how OpmlWomp knows it. */
  riverWompUrl: string;
  clock: Clock;
}

/**
 * Has RiverWomp follow the list that a person linked, and stops that again. OpmlWomp and RiverWomp
 * say what is there already, so each of these can be run again from any point where it was cut off.
 */
export class Following {
  private readonly deps: FollowingDeps;
  /** The last thing that each person asked for. Two tabs would undo each other's half-done work. */
  private readonly last = new Map<PersonId, Promise<unknown>>();

  constructor(deps: FollowingDeps) {
    this.deps = deps;
  }

  /**
   * Lets RiverWomp read the linked list if it may not, and stores the river that follows it. Gives
   * the reason when RiverWomp has the river but could not read the list just now. Fails with a
   * `ListsError` or a `RiverError`.
   */
  start(person: PersonId): Promise<string | undefined> {
    return this.inTurn(person, async () => {
      const { setups } = this.deps.store;
      const { connection, listId, river: before } = setups.of(person);
      if (connection === undefined || listId === undefined) return undefined;
      const { opmlLists, rivers, riverWompUrl, clock } = this.deps;
      const list = await opmlLists.get(connection, listId);
      if (isHiddenFrom(riverWompUrl, list)) await opmlLists.share(connection, listId, riverWompUrl);
      const river = await rivers.follow(connection, list.url);
      setups.keepRiver(person, river, clock());
      // The list has another address by now, so RiverWomp made another river for it.
      if (before?.isOurs && before.id !== river.id) await this.hasRemoved(connection, before.id);
      return river.listError;
    });
  }

  /**
   * Unlinks the list, and removes its river if ReaderWomp made that. A river that RiverWomp does not
   * answer about is left there, so that nobody has to wait for RiverWomp to unlink a list. Linking the
   * list again uses that river again.
   */
  end(person: PersonId): Promise<'unlinked' | 'river-left'> {
    return this.inTurn(person, async () => {
      const { setups } = this.deps.store;
      const { connection, river } = setups.of(person);
      // First, because its id is only here. Cut off after this, unlinking can be asked again.
      const isGone = !river?.isOurs || (await this.hasRemoved(connection, river.id));
      setups.unlinkList(person);
      return isGone ? 'unlinked' : 'river-left';
    });
  }

  private async hasRemoved(connection: Grant | undefined, riverId: string): Promise<boolean> {
    if (connection === undefined) return false;
    try {
      await this.deps.rivers.remove(connection, riverId);
      return true;
    } catch (error) {
      if (!(error instanceof RiverError)) throw error;
      log.error('A river could not be removed', error);
      return false;
    }
  }

  private async inTurn<T>(person: PersonId, work: () => Promise<T>): Promise<T> {
    const mine = Promise.resolve(this.last.get(person)?.catch(() => undefined)).then(work);
    this.last.set(person, mine);
    try {
      return await mine;
    } finally {
      if (this.last.get(person) === mine) this.last.delete(person);
    }
  }
}
