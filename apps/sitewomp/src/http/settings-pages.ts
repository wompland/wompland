import { parseSettings } from '../content/site-settings.ts';
import { CONFIG_FILE, parseSiteConfig } from '../site-config.ts';
import {
  collectionSettingsPage,
  contentSettingsPage,
  siteSettingsPage,
  type TypedCollection,
} from '../ui/settings.ts';
import type { OwnContent } from './own-content.ts';
import { pageSender, type PersonContext } from './own-site.ts';
import { SettingsFiles } from './settings-files.ts';
import type { SettingsRoutesDeps } from './settings-routes.ts';
import { problemIn } from './site-content.ts';

/** Answers with the pages of the settings, and with why one was not saved. */
export class SettingsPages {
  readonly #files: SettingsFiles;
  readonly #page: ReturnType<typeof pageSender>;

  constructor({ files, config }: SettingsRoutesDeps) {
    this.#files = new SettingsFiles(files);
    this.#page = pageSender(config.signIn.issuer);
  }

  async showSite(c: PersonContext, asked: OwnContent, why?: string): Promise<Response> {
    const { shown, site, config } = asked;
    if (config?.settings === undefined) {
      return this.#page(c, siteSettingsPage({ shown, version: '', problem: why }, undefined));
    }
    const { text, version = '' } = await this.#files.read(site, config.settings);
    try {
      const settings = parseSettings(text);
      const props = { shown, version, problem: why };
      return this.#page(c, siteSettingsPage(props, settings), why === undefined ? 200 : 409);
    } catch (error) {
      return this.#page(
        c,
        siteSettingsPage({ shown, version, problem: problemIn(error) }, {}),
        409,
      );
    }
  }

  /** Shows what the admin edits. */
  async showContent(
    c: PersonContext,
    { shown, site, config }: OwnContent,
    typed?: { problem: string; text?: string },
  ): Promise<Response> {
    const { text = '', version = '' } = await this.#files.read(site, CONFIG_FILE);
    const problem = typed?.problem ?? (config === undefined ? mistakeIn(text) : undefined);
    const body = contentSettingsPage({ shown, version, problem }, config, typed?.text ?? text);
    return this.#page(c, body, problem === undefined ? 200 : 409);
  }

  async showCollection(
    c: PersonContext,
    { shown, site }: OwnContent,
    typed: TypedCollection,
    { saved, problem }: { saved?: string | undefined; problem?: string } = {},
  ): Promise<Response> {
    const { version = '' } = await this.#files.read(site, CONFIG_FILE);
    const body = collectionSettingsPage({ shown, version, problem }, typed, saved);
    return this.#page(c, body, problem === undefined ? 200 : 409);
  }
}

/** What is wrong with a config, if anything is. */
function mistakeIn(text: string): string | undefined {
  try {
    parseSiteConfig(text);
    return undefined;
  } catch (error) {
    return problemIn(error);
  }
}
