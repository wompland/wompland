import type { Url } from '@wompland/domain';
import type { Grant } from '@wompland/oidc-client';

import type { FeedIcon, Rivers } from './rivers.ts';
import { DAY_MS, MINUTE_MS, SECOND_MS, type Clock } from './time.ts';

/** RiverWomp answers from its own database, so this is quick and still leaves it room. */
const ASKED_AT_ONCE = 4;
/** How long a page's icon waits for RiverWomp. The answer is kept for the next page either way. */
const PATIENCE_MS = SECOND_MS;
/** After RiverWomp failed for someone, it is not asked for each of their other icons too. */
const REST_AFTER_FAILURE_MS = MINUTE_MS;
const KEEP_FOR_MS = { image: DAY_MS, none: DAY_MS, unknown: 10 * MINUTE_MS };

/** An icon of a few KB is usual. RiverWomp keeps larger ones too. */
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_ICONS = 5_000;

const UNKNOWN: FeedIcon = { kind: 'unknown' };

interface KeptIcon {
  icon: FeedIcon;
  until: number;
}

/**
 * The icons of feeds, as RiverWomp has them, kept in memory. Whoever asks for one has to have the
 * feed already: the address of a private feed is enough to get its icon here.
 */
export class FeedIcons {
  readonly #rivers: Pick<Rivers, 'icon'>;
  readonly #clock: Clock;
  /** The one used longest ago is first. */
  readonly #kept = new Map<Url, KeptIcon>();
  readonly #asking = new Map<Url, Promise<FeedIcon>>();
  readonly #restUntil = new Map<string, number>();
  readonly #waiting: (() => void)[] = [];
  #asked = 0;
  #bytes = 0;

  constructor(rivers: Pick<Rivers, 'icon'>, clock: Clock) {
    this.#rivers = rivers;
    this.#clock = clock;
  }

  /** `unknown` when RiverWomp does not know, does not answer or takes long. Never fails. */
  async of(grant: Grant, feedUrl: Url): Promise<FeedIcon> {
    const kept = this.#kept.get(feedUrl);
    if (kept !== undefined && kept.until > this.#now()) {
      this.#kept.delete(feedUrl);
      this.#kept.set(feedUrl, kept);
      return kept.icon;
    }
    return Promise.race([this.#ask(grant, feedUrl), later(kept?.icon ?? UNKNOWN)]);
  }

  #ask(grant: Grant, feedUrl: Url): Promise<FeedIcon> {
    let asking = this.#asking.get(feedUrl);
    if (asking === undefined) {
      asking = this.#askInTurn(grant, feedUrl).finally(() => this.#asking.delete(feedUrl));
      this.#asking.set(feedUrl, asking);
    }
    return asking;
  }

  async #askInTurn(grant: Grant, feedUrl: Url): Promise<FeedIcon> {
    if (this.#asked >= ASKED_AT_ONCE) {
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    } else {
      this.#asked++;
    }
    try {
      if (this.#isResting(grant)) return this.#lastOf(feedUrl);
      const icon = await this.#rivers.icon(grant, feedUrl);
      this.#keep(feedUrl, icon);
      return icon;
    } catch {
      // The sync asks the same womp every few minutes. It logs the failure, and the page shows it.
      this.#restUntil.set(grant.refreshToken, this.#now() + REST_AFTER_FAILURE_MS);
      return this.#lastOf(feedUrl);
    } finally {
      // The next one takes this one's place, so the number asked at once stays the same.
      const next = this.#waiting.shift();
      if (next === undefined) this.#asked--;
      else next();
    }
  }

  #isResting({ refreshToken }: Grant): boolean {
    const until = this.#restUntil.get(refreshToken);
    if (until === undefined) return false;
    if (until > this.#now()) return true;
    this.#restUntil.delete(refreshToken);
    return false;
  }

  #lastOf(feedUrl: Url): FeedIcon {
    return this.#kept.get(feedUrl)?.icon ?? UNKNOWN;
  }

  #keep(feedUrl: Url, icon: FeedIcon): void {
    this.#forget(feedUrl);
    this.#kept.set(feedUrl, { icon, until: this.#now() + KEEP_FOR_MS[icon.kind] });
    this.#bytes += sizeOf(icon);
    for (const [oldest] of this.#kept) {
      if (this.#bytes <= MAX_BYTES && this.#kept.size <= MAX_ICONS) return;
      this.#forget(oldest);
    }
  }

  #forget(feedUrl: Url): void {
    const kept = this.#kept.get(feedUrl);
    if (kept === undefined) return;
    this.#bytes -= sizeOf(kept.icon);
    this.#kept.delete(feedUrl);
  }

  #now(): number {
    return this.#clock().getTime();
  }
}

const sizeOf = (icon: FeedIcon) => (icon.kind === 'image' ? icon.bytes.byteLength : 0);

const later = (icon: FeedIcon) =>
  new Promise<FeedIcon>((resolve) => setTimeout(() => resolve(icon), PATIENCE_MS).unref());
