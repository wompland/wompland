import type { ReleaseFiles } from './releases.ts';
import type { SiteName } from './site.ts';

/** What visitors see now. It is in memory, so a switch is one step and nobody gets half a release. */
export class LiveSites {
  readonly #sitesUrl: URL;
  readonly #byHost = new Map<string, ReleaseFiles>();

  /** Each site is on a subdomain of `sitesUrl`. */
  constructor(sitesUrl: string) {
    this.#sitesUrl = new URL(sitesUrl);
  }

  addressOf(site: SiteName): string {
    return `${this.#sitesUrl.protocol}//${this.#hostOf(site)}/`;
  }

  show(site: SiteName, files: ReleaseFiles): void {
    this.#byHost.set(this.#hostOf(site), files);
  }

  /** The files of the site at a host, such as `blog.womp.land`. */
  at(host: string): ReleaseFiles | undefined {
    return this.#byHost.get(host.toLowerCase());
  }

  #hostOf(site: SiteName): string {
    return `${site}.${this.#sitesUrl.host}`;
  }
}
