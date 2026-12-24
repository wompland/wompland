import type { Sites } from './db/sites.ts';
import type { DeployKeys } from './deploy-keys.ts';
import type { Folders } from './folders.ts';
import type { Site, SiteName } from './site.ts';

/** Adds sites, and removes those that nobody could visit yet. */
export class SiteRegistry {
  readonly #sites: Sites;
  readonly #folders: Folders;
  readonly #keys: DeployKeys;

  constructor(sites: Sites, folders: Folders, keys: DeployKeys) {
    this.#sites = sites;
    this.#folders = folders;
    this.#keys = keys;
  }

  /** Makes the key of the site too. False when another site has the name. */
  async add(site: Pick<Site, 'name' | 'owner' | 'remote'>): Promise<boolean> {
    if (!this.#sites.add(site)) return false;
    try {
      // A crash while a site was removed can leave its files.
      await this.#folders.removeAll(site.name);
      await this.#keys.make(site.name);
    } catch (error) {
      this.#sites.remove(site.name);
      throw error;
    }
    return true;
  }

  async remove(name: SiteName): Promise<void> {
    this.#sites.remove(name);
    await this.#folders.removeAll(name);
  }
}
