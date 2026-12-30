import type { ContentFiles } from '../content/content-files.ts';
import type { FilePath } from '../file-path.ts';
import { CONFIG_FILE, parseSiteConfig } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site } from '../site.ts';
import { lastText } from './entry-form.ts';
import { authorOf } from './site-content.ts';

/** `wompland.json` as it is written, so that a change keeps the order of its names. */
export type ConfigJson = Record<string, unknown> & { collections?: Record<string, unknown> };

const OUTDATED = 'It was not saved, because the file changed after you opened it.';

/** Reads and saves the files that hold the settings of a site. */
export class SettingsFiles {
  readonly #files: ContentFiles;

  constructor(files: ContentFiles) {
    this.#files = files;
  }

  async read(
    site: Site,
    path: string,
  ): Promise<{ text: string | undefined; version: string | undefined }> {
    const file = await this.#files.read(site, path as FilePath);
    if (file !== undefined && file.text === undefined) {
      throw new SiteProblem(`${path} is not text, or it is too long to change here.`);
    }
    return { text: file?.text, version: file?.version };
  }

  async save(site: Site, path: string, content: string, seen: string): Promise<void> {
    const { text, version } = await this.read(site, path);
    if (text === content) return;
    if ((version ?? '') !== seen) throw new SiteProblem(OUTDATED);
    const writes = [{ path: path as FilePath, content, version }];
    await this.#files.save(site, { writes, deletions: [] }, authorOf(site));
  }

  async saveConfig(
    site: Site,
    form: FormData,
    change: (json: ConfigJson) => ConfigJson,
  ): Promise<void> {
    const { text = '{}' } = await this.read(site, CONFIG_FILE);
    // Says what is wrong with one that has to be repaired first.
    parseSiteConfig(text);
    const content = asJson(change(JSON.parse(text) as ConfigJson));
    parseSiteConfig(content);
    await this.save(site, CONFIG_FILE, content, versionIn(form));
  }
}

export const asJson = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
/** The version of the file that the person saw. */
export const versionIn = (form: FormData) => lastText(form, 'version') ?? '';
