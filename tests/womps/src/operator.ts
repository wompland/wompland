import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Browser } from './browser.ts';
import type { Page } from './browser.ts';
import type { AppName } from './running-app.ts';
import { freeAddress, RunningApp } from './running-app.ts';

export type WompName = Exclude<AppName, 'authwomp'>;

const LABEL: Record<WompName, string> = {
  opmlwomp: 'OpmlWomp',
  pinwomp: 'PinWomp',
  readerwomp: 'ReaderWomp',
  riverwomp: 'RiverWomp',
  sitewomp: 'SiteWomp',
  tubewomp: 'TubeWomp',
};

/** Someone who runs womps of their own, with a browser that is signed in to their AuthWomp as its admin. */
export class Operator {
  readonly browser = new Browser();
  readonly #folder: string;
  readonly #authWomp: RunningApp;
  readonly #womps: RunningApp[] = [];
  /** The page of each womp in /admin that was added by its address. */
  readonly #adminPages = new Map<RunningApp, URL>();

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

  /**
   * Runs a womp with only its own address and AuthWomp's besides `settings`, adds it to AuthWomp
   * by its address and approves everything it asks for that can be approved. `APP_URL` is for a
   * womp whose address another one has to know before it runs.
   */
  async add(name: WompName, settings: Record<string, string> = {}): Promise<RunningApp> {
    const address = settings.APP_URL ?? (await freeAddress());
    const womp = await RunningApp.start(name, address, {
      [`${name.toUpperCase()}_DB`]: join(this.#folder, `${name}.db`),
      OIDC_ISSUER: this.#authWomp.address,
      ...settings,
      APP_URL: address,
    });
    this.#womps.push(womp);
    const app = await this.browser.submit(`${this.#authWomp.address}/admin/clients/by-address`, {
      name: LABEL[name],
      address,
    });
    this.#adminPages.set(womp, app.url);
    await this.approve(womp);
    return womp;
  }

  /** Approves what a womp asks for, which can be more once the womps it asks are there too. */
  async approve(womp: RunningApp): Promise<void> {
    const page = this.#pageInAdmin(womp);
    const changes = hiddenField('changes', await this.browser.open(page));
    await this.browser.submit(`${page.href}/approve`, { changes });
  }

  /** Says in /admin that a womp is part of WompLand, so that AuthWomp asks nobody about it. */
  async makePartOfWompLand(womp: RunningApp): Promise<void> {
    const page = this.#pageInAdmin(womp);
    await this.browser.submit(`${page.href}/access`, {
      access: 'everyone',
      part_of_wompland: 'on',
    });
  }

  /** The person's own account page. */
  account(): Promise<Page> {
    return this.browser.open(`${this.#authWomp.address}/account`);
  }

  /** Clicks **Connect** on the page of AuthWomp that a womp sent the person to. */
  agree(page: Page): Promise<Page> {
    return this.browser.submit(page.url, {
      user: hiddenField('user', page),
      scopes: hiddenField('scopes', page),
      decision: 'connect',
    });
  }

  async stop(): Promise<void> {
    await Promise.all([this.#authWomp, ...this.#womps].map((app) => app.stop()));
    await rm(this.#folder, { recursive: true });
  }

  #pageInAdmin(womp: RunningApp): URL {
    const page = this.#adminPages.get(womp);
    if (page === undefined) throw new Error(`${womp.address} was not added by its address`);
    return page;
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

function hiddenField(name: string, { url, body }: Page): string {
  const value = new RegExp(`name="${name}" value="([^"]*)"`).exec(body)?.[1];
  if (value === undefined) throw new Error(`${url.href} has no field ${name}:\n${body}`);
  return value.replaceAll('&quot;', '"').replaceAll('&amp;', '&');
}

function valueNamed(label: string, page: string): string {
  const value = new RegExp(`${label}</dt>\\s*<dd><code[^>]*>([^<]+)</code>`).exec(page)?.[1];
  if (value === undefined) throw new Error(`The page shows no ${label}:\n${page}`);
  return value;
}
