import { log } from '@wompland/telemetry';

import type { Link } from './db/syncs.ts';
import type { PersonId } from './person.ts';
import { PersonSync, SyncOvertaken, type SyncDeps } from './person-sync.ts';
import { RiverError } from './rivers.ts';
import type { Connection } from './setup.ts';
import { HOUR_MS, isNewlyFollowed, MINUTE_MS, SECOND_MS } from './time.ts';

const SYNC_EVERY_MS = 5 * MINUTE_MS;
/** A connection that is refused mostly stays refused until someone does something about it. */
const RETRY_REFUSED_EVERY_MS = HOUR_MS;
/** RiverWomp still reads the feeds of a list that it just began to follow, and someone is waiting. */
const SYNC_NEW_EVERY_MS = 15 * SECOND_MS;
const LOOK_FOR_WORK_EVERY_MS = 15 * SECOND_MS;

/** Keeps the feeds and posts of everyone who has a river up to date, also while they are away. */
export class Syncs {
  private readonly deps: SyncDeps;
  private readonly running = new Map<PersonId, Promise<void>>();
  private timer: NodeJS.Timeout | undefined;
  private isStopping = false;

  constructor(deps: SyncDeps) {
    this.deps = deps;
  }

  /** Syncs one person after the other, as each is due, until `stop`. */
  start(): void {
    void this.syncDue().finally(() => {
      if (!this.isStopping) this.timer = setTimeout(() => this.start(), LOOK_FOR_WORK_EVERY_MS);
    });
  }

  /** Nothing is stored after this, so the store can close. */
  stop(): void {
    this.isStopping = true;
    clearTimeout(this.timer);
  }

  async syncDue(): Promise<void> {
    for (const person of this.deps.store.setups.peopleWithRivers()) {
      if (this.isStopping) return;
      if (this.isDue(person)) await this.sync(person);
    }
  }

  /**
   * Syncs one person now, or waits for the sync of theirs that is running. Does nothing for
   * someone without a river. Never fails: `store.syncs.state` says what went wrong.
   */
  sync(person: PersonId): Promise<void> {
    let running = this.running.get(person);
    if (running === undefined) {
      running = this.run(person, (sync) => sync.run()).finally(() => this.running.delete(person));
      this.running.set(person, running);
    }
    return running;
  }

  /**
   * Reads only the person's list again, to show a change that was just made in OpmlWomp. It can
   * run beside `sync`, because the older of two answers is never kept.
   */
  syncList(person: PersonId): Promise<void> {
    return this.run(person, (sync) => sync.syncList());
  }

  /**
   * Gets the posts of a feed that the person's list just got, which RiverWomp has yet to read.
   * Never fails: without RiverWomp, they come with a later sync.
   */
  async syncNewFeed(person: PersonId, feedUrl: string): Promise<void> {
    const { connection, link } = this.linkOf(person);
    if (connection === undefined || link === undefined) return;
    try {
      await this.deps.rivers.refresh(connection, link.riverId, feedUrl);
    } catch (error) {
      if (!(error instanceof RiverError)) throw error;
      log.error('RiverWomp did not read a new feed of a list', error);
      return;
    }
    // One that runs already may have asked for the posts too early.
    await this.running.get(person);
    await this.sync(person);
  }

  private async run(person: PersonId, work: (sync: PersonSync) => Promise<void>): Promise<void> {
    const { connection, link } = this.linkOf(person);
    if (connection === undefined || link === undefined) return;
    const isStopping = () => this.isStopping;
    try {
      await work(new PersonSync(this.deps, { link, connection, isStopping }));
    } catch (error) {
      // The store closes while a sync still waits for an answer.
      if (!(error instanceof SyncOvertaken) && !this.isStopping) log.error('A sync failed', error);
    }
  }

  private linkOf(person: PersonId): { connection?: Connection | undefined; link?: Link } {
    const { connection, listId, river } = this.deps.store.setups.of(person);
    if (listId === undefined || river === undefined) return { connection };
    return { connection, link: { person, listId, riverId: river.id } };
  }

  private isDue(person: PersonId): boolean {
    const { syncs, setups } = this.deps.store;
    const now = this.deps.clock();
    const { connection, link } = this.linkOf(person);
    const { triedAt, opmlWomp, riverWomp } = syncs.state(person);
    if (triedAt === undefined || (link !== undefined && !syncs.hasBegun(link))) return true;
    const isRefused =
      [opmlWomp?.problem, riverWomp?.problem].some(
        (problem) => problem === 'disconnected' || problem === 'not-allowed',
      ) && !(connection !== undefined && connection.connectedAt > triedAt);
    const usual = isNewlyFollowed(setups.followedAt(person), now)
      ? SYNC_NEW_EVERY_MS
      : SYNC_EVERY_MS;
    const wait = isRefused ? RETRY_REFUSED_EVERY_MS : usual;
    return now.getTime() - triedAt.getTime() >= wait;
  }
}
