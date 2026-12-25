import { log } from '@wompland/telemetry';

import type { Sites } from '../db/sites.ts';
import type { Publisher } from '../publisher.ts';
import type { Releases } from '../releases.ts';
import type { Site, SiteName } from '../site.ts';
import type { Collections } from './collections.ts';
import { instantIn } from './fields.ts';

export interface ScheduleDeps {
  sites: Sites;
  releases: Releases;
  publisher: Publisher;
  collections: Collections;
}

/** The date of the next post, for as long as no other build comes. */
interface Next {
  builtAt: number;
  at: number;
}

/** Builds a site again when the date of a post comes, because a build leaves out what is still to come. */
export class Schedule {
  readonly #deps: ScheduleDeps;
  readonly #next = new Map<SiteName, Next>();

  constructor(deps: ScheduleDeps) {
    this.#deps = deps;
  }

  async publishDue(now = Date.now()): Promise<void> {
    for (const site of this.#deps.sites.all()) {
      try {
        if (await this.#isDue(site, now)) this.#deps.publisher.publish(site.name);
      } catch (error) {
        // Such as a folder that is not there. The other sites still get their posts.
        log.error(`The posts of ${site.name} with a date could not be published`, error);
      }
    }
  }

  async #isDue(site: Site, now: number): Promise<boolean> {
    if (site.liveRelease === undefined || this.#deps.publisher.isBusy(site)) return false;
    return (await this.#nextOf(site)) <= now && !(await this.#wentBack(site));
  }

  async #nextOf(site: Site): Promise<number> {
    const known = this.#next.get(site.name);
    if (known?.builtAt === site.builtAt) return known.at;
    // One that cannot be read is tried again after its next build, and not every minute.
    this.#next.set(site.name, { builtAt: site.builtAt, at: Infinity });
    const at = Math.min(...(await this.#datesOf(site)).filter((date) => date > site.builtAt));
    this.#next.set(site.name, { builtAt: site.builtAt, at });
    return at;
  }

  async #datesOf(site: Site): Promise<number[]> {
    const { collections } = this.#deps;
    const config = await collections.configOf(site);
    const posts = Object.values(config?.collections ?? {}).filter(({ type }) => type === 'posts');
    const dates = await Promise.all(
      posts.map((one) =>
        collections.list(site, one, ({ data }) =>
          data.draft === true ? undefined : instantIn(data.date)?.epochMilliseconds,
        ),
      ),
    );
    return dates.flat().filter((date) => date !== undefined);
  }

  /** Whoever went back to an earlier release keeps it until they save again. */
  async #wentBack({ name, liveRelease }: Site): Promise<boolean> {
    const [newest] = await this.#deps.releases.list(name);
    return newest !== liveRelease;
  }
}
