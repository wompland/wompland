import { DAY, HOUR, MINUTE } from '../time.ts';
import type { ListRow, River } from '../db/store.ts';
import { Background } from './background.ts';
import type { PollContext } from './context.ts';
import { FeedChecker } from './feed-checker.ts';
import { KeyedLimiter } from './limiter.ts';
import { ListRefresher } from './list-refresher.ts';

const TICK_MS = 15_000;
/** Only reads the database until a registration is due, so it can run often. */
const RENEW_CHECK_MS = 5 * MINUTE;
const DUE_BATCH_PER_SLOT = 4;
/** Push notifications are unauthenticated, so one resource is fetched at most this often. */
const NOTIFY_COOLDOWN_MS = MINUTE;
/** A womp that says a list changed is trusted, but one import can change a list hundreds of times. */
const NOTICE_COOLDOWN_MS = 5_000;
/** A swept guid is forgotten once this long has passed since a fetch last skipped it. */
const TOMBSTONE_RETENTION_MS = 365 * DAY;
/** A womp that copies posts and was away for longer reads them all again. */
const REMOVAL_RETENTION_MS = 30 * DAY;

/**
 * Decides when lists and feeds are fetched: on a timer, on push notifications, and
 * when the rivers change. Each has a next check in the database, which the timer
 * acts on. Fetching itself is delegated.
 */
export class Poller {
  private readonly ctx: PollContext;
  private readonly limiter: KeyedLimiter;
  private readonly pushes: Background;
  private readonly lists: ListRefresher;
  private readonly feeds: FeedChecker;
  private readonly timers: NodeJS.Timeout[] = [];
  /** The lists that are read again soon because their womp said that they changed. */
  private readonly changed = new Map<string, NodeJS.Timeout>();
  private readonly stopping = new AbortController();

  constructor(ctx: PollContext) {
    this.ctx = ctx;
    this.limiter = new KeyedLimiter(ctx.config.fetchConcurrency, (key, err) =>
      ctx.log(`poller: ${key}: ${(err as Error).stack ?? String(err)}`),
    );
    this.pushes = new Background((err) =>
      ctx.log(`poller: push: ${(err as Error).stack ?? String(err)}`),
    );
    this.lists = new ListRefresher(ctx, this.stopping.signal, this.pushes);
    this.feeds = new FeedChecker(ctx, this.stopping.signal, this.pushes);
  }

  /**
   * The next check is set to the TTL as the refresh starts, so a push ping that
   * arrives during it brings that forward. However it ends, the list is not due again
   * until a cooldown after, so pings cannot keep a slow list refreshing back to back.
   */
  refreshList(opmlUrl: string): Promise<void> {
    const { store, clock, config } = this.ctx;
    return this.limiter.run(`list:${opmlUrl}`, async () => {
      store.lists.scheduleCheck(opmlUrl, clock.iso(config.opmlTtlMs));
      try {
        const joined = await this.lists.refresh(opmlUrl);
        for (const feedUrl of joined) this.checkFeedNow(feedUrl);
      } finally {
        store.lists.checkNoSoonerThan(opmlUrl, clock.iso(NOTIFY_COOLDOWN_MS));
      }
    });
  }

  /**
   * Reads a list now, however lately it was read, for someone who has just begun to follow it
   * or to share it. A reading under way may have begun before that, so another one follows it,
   * unless it is the first one.
   */
  async readList(address: string): Promise<void> {
    const isFirst = this.ctx.store.lists.get(address)?.whenChecked === null;
    if (!isFirst) await this.limiter.settled(`list:${address}`);
    await this.refreshList(address);
  }

  /**
   * Reads a river's list, which just got a feed, and then that feed. A reading of the list under
   * way may have begun before that, so another one follows it.
   */
  async readNewFeed({ owner, id, opmlUrl }: River, feedUrl: string): Promise<void> {
    await this.limiter.settled(`list:${opmlUrl}`);
    await this.refreshList(opmlUrl);
    const { rivers, lists, visibility, feedAliases } = this.ctx.store;
    // The reading may have made the river private, or it may be gone by now.
    const river = rivers.listFor(owner).find((one) => one.id === id);
    const listed = river ? lists.feedUrls(visibility.copyShownBy(river).key) : [];
    if (listed.includes(feedAliases.canonical(feedUrl))) await this.checkFeed(feedUrl);
  }

  /** Resolves when the push registrations under way have ended. */
  pushSettled(): Promise<void> {
    return this.pushes.settled();
  }

  /** The womp that has this list says that it changed, or who may read it. */
  listChanged(address: string): void {
    const list = this.ctx.store.lists.get(address);
    if (!list || this.changed.has(address)) return;
    const readAt = list.whenChecked === null ? 0 : Date.parse(list.whenChecked);
    const wait = Math.max(0, readAt + NOTICE_COOLDOWN_MS - this.ctx.clock.nowMs());
    const readAgain = () => {
      this.changed.delete(address);
      void this.readList(address);
    };
    this.changed.set(address, setTimeout(readAgain, wait));
  }

  /** A feed that moved is checked at the URL it moved to. */
  checkFeed(url: string): Promise<void> {
    const feedUrl = this.ctx.store.feedAliases.canonical(url);
    return this.limiter.run(`feed:${feedUrl}`, () => this.feeds.check(feedUrl));
  }

  /**
   * A push notification named this URL: fetch it now, skipping any TTL. Inside the
   * cooldown it is scheduled for when the cooldown ends.
   */
  notify(resourceUrl: string): void {
    const list = this.ctx.store.lists.get(resourceUrl);
    if (list) this.notifyList(list);
    else this.notifyFeed(this.ctx.store.feedAliases.canonical(resourceUrl));
  }

  /**
   * Makes the lists match what the rivers name, drops push for the lists and feeds that no
   * river uses any more, and fetches the new lists. Call it after any change to a river.
   */
  syncLists(): void {
    const { store, push, clock } = this.ctx;
    store.lists.sync(store.rivers.opmlUrls(), clock.iso());
    for (const { resourceUrl } of store.subscriptions.all()) {
      if (!store.subscriptions.isFollowed(resourceUrl)) void push.drop(resourceUrl);
    }
    this.refreshDueLists();
  }

  start(): void {
    this.sweep();
    this.tick();
    this.timers.push(
      setInterval(() => this.tick(), TICK_MS),
      setInterval(() => this.sweep(), HOUR),
      setInterval(() => void this.ctx.push.renewDue(), RENEW_CHECK_MS),
    );
  }

  /**
   * Aborts feed and list fetches in flight, drops queued ones, and waits for the rest
   * to settle. Push registrations run on their own timeout and are not aborted.
   */
  async stop(): Promise<void> {
    this.timers.forEach(clearInterval);
    for (const timer of this.changed.values()) clearTimeout(timer);
    this.limiter.close();
    this.stopping.abort();
    await this.limiter.drain();
    await this.pushSettled();
  }

  /** A refresh already running may have fetched the list already, so it is due anyway. */
  private notifyList({ opmlUrl, whenChecked }: ListRow): void {
    const now = this.ctx.clock.nowMs();
    const at = Math.max(this.cooldownEnd(whenChecked), now);
    this.ctx.store.lists.checkSoon(opmlUrl, new Date(at).toISOString());
    if (at === now) void this.refreshList(opmlUrl);
  }

  private notifyFeed(feedUrl: string): void {
    const state = this.ctx.store.feeds.pollState(feedUrl);
    if (!state) return;
    const at = this.cooldownEnd(state.whenChecked);
    if (at <= this.ctx.clock.nowMs()) this.checkFeedNow(feedUrl);
    else this.ctx.store.feeds.checkSoon(feedUrl, new Date(at).toISOString());
  }

  private cooldownEnd(whenChecked: string | null): number {
    return whenChecked === null ? 0 : Date.parse(whenChecked) + NOTIFY_COOLDOWN_MS;
  }

  private checkFeedNow(feedUrl: string): void {
    this.ctx.store.feeds.checkSoon(feedUrl, this.ctx.clock.iso());
    void this.checkFeed(feedUrl);
  }

  private tick(): void {
    this.refreshDueLists();
    const batch = this.ctx.config.fetchConcurrency * DUE_BATCH_PER_SLOT;
    for (const due of this.ctx.store.feeds.due(this.ctx.clock.iso(), batch)) {
      if (!this.limiter.isRunning(`feed:${due.feedUrl}`)) void this.checkFeed(due.feedUrl);
    }
  }

  private refreshDueLists(): void {
    for (const opmlUrl of this.ctx.store.lists.due(this.ctx.clock.iso()))
      void this.refreshList(opmlUrl);
  }

  private sweep(): void {
    const { config, clock, store, log } = this.ctx;
    const removed = store.sweep({
      now: clock.iso(),
      itemsBefore: clock.iso(-config.itemTtlMs),
      feedsBefore: clock.iso(-config.feedRetentionMs),
      tombstonesBefore: clock.iso(-TOMBSTONE_RETENTION_MS),
      removalsBefore: clock.iso(-REMOVAL_RETENTION_MS),
    });
    if (removed.items || removed.feeds) {
      log(`sweep: deleted ${removed.items} items, ${removed.feeds} feeds`);
    }
  }
}
