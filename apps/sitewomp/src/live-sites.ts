import type { Domains } from './db/domains.ts';
import type { ReleaseFiles } from './releases.ts';
import { parseSiteName, type SiteName } from './site.ts';

export interface LiveSite {
  files: ReleaseFiles;
  /** The main address of the site, when a visitor came to another one. */
  movedTo: string | undefined;
}

/** What visitors see now. It is in memory, so a switch is one step and nobody gets half a release. */
export class LiveSites {
  readonly #sitesUrl: URL;
  readonly #domains: Domains;
  readonly #files = new Map<SiteName, ReleaseFiles>();

  /** Each site is on a subdomain of `sitesUrl`, and on its own domains. */
  constructor(sitesUrl: string, domains: Domains) {
    this.#sitesUrl = new URL(sitesUrl);
    this.#domains = domains;
  }

  /** The address that a site always has. */
  ownAddressOf(site: SiteName): string {
    return this.#addressAt(this.#ownHostOf(site));
  }

  /** The address that the others lead to. */
  addressOf(site: SiteName): string {
    return this.#addressAt(this.#mainHostOf(site));
  }

  show(site: SiteName, files: ReleaseFiles): void {
    this.#files.set(site, files);
  }

  /** The site at a host, such as `blog.womp.land`, when it is live. */
  at(text: string): LiveSite | undefined {
    const host = text.toLowerCase();
    const site = this.#siteAt(host);
    const files = site && this.#files.get(site);
    if (site === undefined || files === undefined) return undefined;
    return { files, movedTo: host === this.#mainHostOf(site) ? undefined : this.addressOf(site) };
  }

  #siteAt(host: string): SiteName | undefined {
    const parent = `.${this.#sitesUrl.host}`;
    if (host.endsWith(parent)) return parseSiteName(host.slice(0, -parent.length));
    return this.#domains.siteAt(host);
  }

  #mainHostOf(site: SiteName): string {
    return this.#domains.mainOf(site) ?? this.#ownHostOf(site);
  }

  #ownHostOf(site: SiteName): string {
    return `${site}.${this.#sitesUrl.host}`;
  }

  #addressAt(host: string): string {
    return `${this.#sitesUrl.protocol}//${host}/`;
  }
}
