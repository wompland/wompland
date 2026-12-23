import { outboundFetchFor } from '@wompland/outbound';

import type { Config } from '../config.ts';
import type { DueIcon, Store } from '../db/store.ts';
import type { Clock } from '../poll/clock.ts';
import { jitter } from '../poll/schedule.ts';
import { DAY, HOUR } from '../time.ts';
import { findIcon, type IconAnswer, type IconFetch, type IconSearch } from './find-icon.ts';

const TICK_MS = 15_000;
/** With one site at a time, this keeps a server that has just been upgraded calm. */
const SITES_PER_TICK = 10;
const IMAGE_AGE_MS = 30 * DAY;
const NONE_AGE_MS = 7 * DAY;

export interface IconKeeperDeps {
  store: Store;
  config: Pick<Config, 'allowPrivateNetworks' | 'userAgent'>;
  clock: Clock;
  log: (message: string) => void;
  /** How to look for a site's icon. Defaults to `findIcon`. */
  find?: (search: IconSearch, icons: IconFetch) => Promise<IconAnswer>;
}

/**
 * Keeps the icon of each site that a followed feed belongs to. It has its own timer and
 * asks for one icon at a time, apart from the Poller, so a slow site or icon service
 * takes no slot from a feed check.
 */
export class IconKeeper {
  private readonly deps: IconKeeperDeps;
  private readonly find: NonNullable<IconKeeperDeps['find']>;
  private readonly stopping = new AbortController();
  private timer: NodeJS.Timeout | undefined;
  private round: Promise<void> | undefined;

  constructor(deps: IconKeeperDeps) {
    this.deps = deps;
    this.find = deps.find ?? findIcon;
  }

  start(): void {
    this.timer = setInterval(() => void this.checkDue(), TICK_MS);
  }

  /** Looks for the icons that are due. A call during a round joins it. */
  checkDue(): Promise<void> {
    this.round ??= this.runRound()
      .catch((err: unknown) => this.deps.log(`icons: ${(err as Error).stack ?? String(err)}`))
      .finally(() => (this.round = undefined));
    return this.round;
  }

  /** Aborts the fetch in flight, which records nothing. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.stopping.abort();
    await this.round;
  }

  private async runRound(): Promise<void> {
    const { store, clock } = this.deps;
    store.icons.syncSites(clock.iso());
    for (const due of store.icons.due(clock.iso(), SITES_PER_TICK)) {
      if (this.stopping.signal.aborted) return;
      await this.check(due);
    }
  }

  private async check({ site, failures, isPublic }: DueIcon): Promise<void> {
    const { store, config, clock } = this.deps;
    const answer = await this.find(
      { site, mayAskService: isPublic },
      {
        outbound: outboundFetchFor(config),
        userAgent: config.userAgent,
        stop: this.stopping.signal,
      },
    );
    if (this.stopping.signal.aborted) return;
    store.icons.record(site, answer, clock.iso(jitter(delayAfter(answer, failures))));
  }
}

function delayAfter(answer: IconAnswer, failuresBefore: number): number {
  if (answer.kind === 'image') return IMAGE_AGE_MS;
  if (answer.kind === 'none') return NONE_AGE_MS;
  return Math.min(HOUR * 2 ** failuresBefore, DAY);
}
