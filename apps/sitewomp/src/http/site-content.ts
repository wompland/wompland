import type { Collections } from '../content/collections.ts';
import { BuildIsRunning, type ContentFiles } from '../content/content-files.ts';
import { timeZoneOf } from '../content/fields.ts';
import { parseSettings, type SiteSettings } from '../content/site-settings.ts';
import type { WebmentionInbox } from '../db/webmentions.ts';
import type { FilePath } from '../file-path.ts';
import type { LiveSites } from '../live-sites.ts';
import type { Publisher } from '../publisher.ts';
import type { SiteConfig } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site } from '../site.ts';
import type { ShownSite } from '../ui/admin.ts';

export interface SiteContentDeps {
  live: LiveSites;
  publisher: Publisher;
  files: ContentFiles;
  collections: Collections;
  inbox: WebmentionInbox;
}

/** What the pages of a site need from its files, whatever they show. */
export interface SiteContent {
  shown: ShownSite;
  /** Undefined for a site whose config has to be repaired first. */
  config: SiteConfig | undefined;
  settings: SiteSettings;
  timeZone: string;
}

export function siteContentReader(deps: SiteContentDeps) {
  const { live, publisher, files, collections, inbox } = deps;
  const settingsOf = async (site: Site, config: SiteConfig | undefined) => {
    if (config?.settings === undefined) return {};
    try {
      return parseSettings((await files.read(site, config.settings as FilePath))?.text);
    } catch (error) {
      // The page of the settings says what is wrong.
      if (error instanceof SiteProblem) return {};
      throw error;
    }
  };
  return async (site: Site): Promise<SiteContent> => {
    const config = await collections.configOf(site);
    const settings = await settingsOf(site, config);
    const shown = {
      site,
      address: live.addressOf(site.name),
      isBusy: publisher.isBusy(site),
      collections: config?.collections ?? {},
      media: config?.media,
      webmentions: config?.settings === undefined ? undefined : inbox.count(site.name, 'waiting'),
    };
    return { shown, config, settings, timeZone: timeZoneOf(settings.timezone) };
  };
}

/** Reads the content of a site, or nothing while there are no files of it to read. */
export function seenContentReader(deps: SiteContentDeps) {
  const contentOf = siteContentReader(deps);
  return async (site: Site): Promise<SiteContent | undefined> => {
    if (site.savedAt === 0) return undefined;
    try {
      return await contentOf(site);
    } catch (error) {
      if (error instanceof BuildIsRunning) return undefined;
      throw error;
    }
  };
}

export const authorOf = ({ ownerName }: Site) => ownerName ?? 'SiteWomp';

/** What the person can do something about. Anything else is a problem of SiteWomp. */
export function problemIn(error: unknown): string {
  if (error instanceof SiteProblem) return error.message;
  throw error;
}
