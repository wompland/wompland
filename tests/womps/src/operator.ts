import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Browser } from './browser.ts';
import type { AppName } from './running-app.ts';
import { freeAddress, RunningApp } from './running-app.ts';

export type WompName = Exclude<AppName, 'authwomp'>;

const LABEL: Record<WompName, string> = {
  opmlwomp: 'OpmlWomp',
  riverwomp: 'RiverWomp',
  tubewomp: 'TubeWomp',
};

/** Someone who runs womps of their own, with a browser that is signed in to their AuthWomp as its admin. */
export class Operator {
  readonly browser = new Browser();
  readonly #folder: string;
  readonly #authWomp: RunningApp;
  readonly #womps: RunningApp[] = [];

  private constructor(folder: string, authWomp: RunningApp) {
    this.#folder = folder;
    this.#authWomp = authWomp;
  }

  /** Starts an AuthWomp with an empty database, and makes the first account. */
  static async start(): Promise<Operator> {
    const folder = await mkdtemp(join(tmpdir(), 'womps-'));
    const address = await freeAddress();
    const authWomp = await RunningApp.start('authwomp', address, {
      AUTHWOMP_ISSUER: address,
      AUTHWOMP_DB: join(folder, 'authwomp.db'),
      AUTHWOMP_MAIL: 'console',
    });
    const operator = new Operator(folder, authWomp);
    try {
      await operator.#makeAccount();
    } catch (error) {
      // Nobody else can stop it, and a running AuthWomp would keep the tests from ending.
      await operator.stop();
      throw error;
    }
    return operator;
  }

  /** Registers a womp in /admin and runs it with only its sign-in settings and `settings`. */
  async run(name: WompName, settings: Record<string, string> = {}): Promise<RunningApp> {
    const address = await freeAddress();
    const { body } = await this.browser.submit(`${this.#authWomp.address}/admin/clients`, {
      name: LABEL[name],
      redirect_uris: `${address}/auth/callback`,
      home_url: address,
    });
    const womp = await RunningApp.start(name, address, {
      [`${name.toUpperCase()}_DB`]: join(this.#folder, `${name}.db`),
      OIDC_ISSUER: this.#authWomp.address,
      OIDC_CLIENT_ID: valueNamed('Client ID', body),
      OIDC_CLIENT_SECRET: valueNamed('Client secret', body),
      APP_URL: address,
      SESSION_SECRET: 'only for this test, 32 characters',
      ...settings,
    });
    this.#womps.push(womp);
    return womp;
  }

  async stop(): Promise<void> {
    await Promise.all([this.#authWomp, ...this.#womps].map((app) => app.stop()));
    await rm(this.#folder, { recursive: true });
  }

  async #makeAccount(): Promise<void> {
    const { address } = this.#authWomp;
    await this.browser.submit(`${address}/login/email`, { email: 'ada@example.com' });
    const token = /verify\?token=([\w-]+)/.exec(this.#authWomp.output)?.[1];
    if (token === undefined) throw new Error('AuthWomp logged no sign-in link');
    await this.browser.submit(`${address}/login/email/verify`, { token });
    await this.browser.submit(`${address}/account/welcome`, { name: 'Ada', username: 'ada' });
  }
}

function valueNamed(label: string, page: string): string {
  const value = new RegExp(`${label}</dt>\\s*<dd><code[^>]*>([^<]+)</code>`).exec(page)?.[1];
  if (value === undefined) throw new Error(`The page shows no ${label}:\n${page}`);
  return value;
}
