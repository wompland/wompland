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
    const { sites, publisher } = this.#deps;
    for (const site of sites.all()) {
      if (site.liveRelease === undefined || publisher.isBusy(site)) continue;
      if ((await this.#nextOf(site)) > now || (await this.#wentBack(site))) continue;
      publisher.publish(site.name);
    }
  }

  async #nextOf(site: Site): Promise<number> {
    const known = this.#next.get(site.name);
    if (known?.builtAt === site.builtAt) return known.at;
    const at = Math.min(...(await this.#datesOf(site)).filter((date) => date > site.builtAt));
    this.#next.set(site.name, { builtAt: site.builtAt, at });
    return at;
  }

  async #datesOf(site: Site): Promise<number[]> {
    const { collections } = this.#deps;
    const config = await collections.configOf(site);
    const posts = Object.values(config?.collections ?? {}).filter(({ type }) => type === 'posts');
    const entries = await Promise.all(posts.map((one) => collections.list(site, one)));
    return entries
      .flat()
      .filter(({ data }) => data.draft !== true)
      .flatMap(({ data }) => instantIn(data.date)?.epochMilliseconds ?? []);
  }

  /** Whoever went back to an earlier release keeps it until they save again. */
  async #wentBack({ name, liveRelease }: Site): Promise<boolean> {
    const [newest] = await this.#deps.releases.list(name);
    return newest !== liveRelease;
  }
}
