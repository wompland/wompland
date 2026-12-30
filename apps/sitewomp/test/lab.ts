import { Database } from '@wompland/sqlite';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve, type ServerType } from '@hono/node-server';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { PersonScope } from '@wompland/domain';
import type { FetchWithToken, OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { builderApp } from '../src/builder/app.ts';
import { buildSite } from '../src/builder/build-site.ts';
import { remoteBuilder } from '../src/builder/builder.ts';
import { endGroup } from '../src/builder/run-command.ts';
import { Collections } from '../src/content/collections.ts';
import { ContentFiles } from '../src/content/content-files.ts';
import { MediaLibrary } from '../src/content/media.ts';
import { Schedule } from '../src/content/schedule.ts';
import { Domains } from '../src/db/domains.ts';
import { MIGRATIONS } from '../src/db/schema.ts';
import { Sites } from '../src/db/sites.ts';
import { Webhooks } from '../src/db/webhooks.ts';
import { WebmentionNews } from '../src/db/webmention-news.ts';
import { WebmentionInbox } from '../src/db/webmentions.ts';
import { DeployKeys } from '../src/deploy-keys.ts';
import { Folders } from '../src/folders.ts';
import { SiteGit } from '../src/git.ts';
import { createAdmin, type SignIn } from '../src/http/admin.ts';
import { byHost } from '../src/http/hosts.ts';
import { webmentionEndpoint } from '../src/http/webmention-endpoint.ts';
import { LiveSites } from '../src/live-sites.ts';
import { Publisher } from '../src/publisher.ts';
import { Releases } from '../src/releases.ts';
import { SiteEditor } from '../src/site-editor.ts';
import { SiteRegistry } from '../src/site-registry.ts';
import { parseSiteName, personIdOf, type Site, type SiteName } from '../src/site.ts';
import type { Starter } from '../src/starter.ts';
import { CommentFiles } from '../src/webmentions/comment-files.ts';
import { Moderation } from '../src/webmentions/moderation.ts';
import { OwnerMail } from '../src/webmentions/owner-mail.ts';
import { WebmentionReceiver } from '../src/webmentions/receiver.ts';

export const APP_URL = 'https://site.example';
const SITES_URL = 'https://sites.example';
export const EMAIL = 'sitewomp@site.example';
/** Only a test that fails waits this long. A build on a busy CI machine takes seconds. */
const WAIT_MS = 30_000;

export const siteName = (text: string): SiteName => {
  const name = parseSiteName(text);
  if (name === undefined) throw new Error(`${text} is not a site name`);
  return name;
};
export const BLOG = siteName('blog');

/** The files of a small site, whose build copies `page.txt` into a page. */
export const SITE_FILES = {
  'wompland.json': JSON.stringify({ build: 'npm run build', output: '_site' }),
  'package.json': JSON.stringify({
    name: 'blog',
    version: '1.0.0',
    scripts: {
      build: 'mkdir -p _site/about && cp page.txt _site/index.html && cp -r extra/. _site',
    },
  }),
  'package-lock.json': JSON.stringify({
    name: 'blog',
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: { '': { name: 'blog', version: '1.0.0' } },
  }),
  'page.txt': 'one\ntwo\nthree\n',
  'extra/about/index.html': 'about',
};

/** Sign-in is tested in @wompland/oidc-client. Here the `x-person` header says who is asking. */
const headerSignIn: SignIn = {
  routes: new Hono<OidcEnv>().get('/auth/login', (c) => c.text('Sign in')),
  requireUser: async (c, next) => {
    const sub = c.req.header('x-person');
    if (!sub) return c.redirect('/auth/login');
    c.set('user', { sub, name: `${sub} Lovelace`, confirmedAt: 0 });
    await next();
  },
  requireAgentToken: () => async (c, next) => {
    const sub = c.req.header('x-person');
    if (!sub) return c.text('Sign in', 401);
    const scopes = (c.req.header('x-scopes') ?? '').split(' ') as PersonScope[];
    c.set('caller', { sub, clientId: 'https://claude.example/client.json', scopes });
    await next();
  },
  signedIn: (c) => Promise.resolve(Boolean(c.req.header('x-person'))),
  connectsWomps: true,
};

export function git(folder: string, ...args: string[]): string {
  const identity = ['-c', 'user.name=Laptop', '-c', 'user.email=laptop@example.com'];
  return execFileSync('git', ['-C', folder, ...identity, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** A person's own copy of a site, and the repository that they push it to. */
export class Laptop {
  readonly remote: string;
  readonly #folder: string;

  constructor(root: string, files: Record<string, string> = SITE_FILES) {
    this.remote = join(root, 'remote.git');
    this.#folder = join(root, 'laptop');
    mkdirSync(root, { recursive: true });
    git(root, 'init', '--quiet', '--bare', '--initial-branch=trunk', this.remote);
    git(root, 'clone', '--quiet', this.remote, this.#folder);
    git(this.#folder, 'checkout', '--quiet', '-B', 'trunk');
    this.push(files);
  }

  push(files: Record<string, string>): void {
    writeFiles(this.#folder, files);
    git(this.#folder, 'add', '--all');
    git(this.#folder, 'commit', '--quiet', '-m', 'From the laptop');
    git(this.#folder, 'push', '--quiet', 'origin', 'trunk');
  }

  /** Tags the newest commit, and pushes that. */
  tag(name: string): void {
    git(this.#folder, 'tag', name);
    git(this.#folder, 'push', '--quiet', 'origin', name);
  }

  /** Deletes a file, and pushes that. */
  remove(path: string): void {
    git(this.#folder, 'rm', '--quiet', path);
    git(this.#folder, 'commit', '--quiet', '-m', 'From the laptop');
    git(this.#folder, 'push', '--quiet', 'origin', 'trunk');
  }

  /** Gets what SiteWomp pushed. */
  pull(): void {
    git(this.#folder, 'pull', '--quiet', 'origin', 'trunk');
  }

  /** What `git log` says about the repository, from new to old. */
  log(format: string): string[] {
    return git(this.remote, 'log', `--format=${format}`, 'trunk').trimEnd().split('\n');
  }

  read(path: string): string {
    return git(this.remote, 'show', `trunk:${path}`);
  }
}

/** SiteWomp with a real git and a real builder, in a folder of its own. */
export class Lab {
  readonly root = mkdtempSync(join(tmpdir(), 'sitewomp-'));
  readonly folders = new Folders({
    dataDir: join(this.root, 'data'),
    workspaceDir: join(this.root, 'workspace'),
  });
  sites: Sites = undefined as unknown as Sites;
  publisher!: Publisher;
  schedule!: Schedule;
  receiver!: WebmentionReceiver;
  ownerMail!: OwnerMail;
  /** Whether a webmention is still to be looked at. */
  hasChecksDue!: () => boolean;
  /** What an empty repository starts from. A test sets it before it starts a site. */
  readonly starter: Starter = { name: 'starter', repository: '', major: 1 };
  /** Answers for the rest of the web. */
  fetchPage: (address: string) => Promise<Response> = () => Promise.reject(new Error('offline'));
  connectsWomps = true;
  /** Answers for AuthWomp when SiteWomp calls it as itself. */
  askAuthWomp: FetchWithToken = () => Promise.reject(new Error('offline'));
  #fetch!: ReturnType<typeof byHost>;
  readonly #builder: ServerType;

  private constructor(builder: ServerType) {
    this.#builder = builder;
    mkdirSync(join(this.root, 'data'), { recursive: true });
    mkdirSync(join(this.root, 'workspace'), { recursive: true });
  }

  static async start(): Promise<Lab> {
    let workspaceDir = '';
    const app = builderApp((order) => buildSite(order, { workspaceDir, end: endGroup }));
    const builder = await new Promise<ServerType>((resolve) => {
      const server = serve({ fetch: app.fetch, port: 0 }, () => resolve(server));
    });
    const lab = new Lab(builder);
    workspaceDir = join(lab.root, 'workspace');
    await lab.restart();
    return lab;
  }

  /** Stops SiteWomp at once, and starts it again on the same data. */
  async restart(whileStopped = () => {}): Promise<void> {
    const { folders, root } = this;
    if (this.sites !== undefined) {
      this.sites.nextToBuild = () => undefined;
      this.sites.nextToCommit = () => undefined;
    }
    whileStopped();
    const db = new Database(join(root, 'data', 'sitewomp.db'), { migrations: MIGRATIONS });
    this.sites = new Sites(db);
    const domains = new Domains(db);
    const webhooks = new Webhooks(db);
    const inbox = new WebmentionInbox(db);
    const news = new WebmentionNews(db);
    const { sites } = this;
    const keys = new DeployKeys(folders);
    const releases = new Releases(folders);
    const live = new LiveSites(SITES_URL, domains);
    const { port } = this.#builder.address() as AddressInfo;
    const gitOf = ({ name, remote }: Site) =>
      new SiteGit({
        gitDir: folders.git(name),
        workspace: folders.workspace(name),
        remote,
        ssh: 'false',
        email: EMAIL,
      });
    this.publisher = new Publisher({
      sites,
      folders,
      releases,
      live,
      builder: remoteBuilder(`http://127.0.0.1:${port}`),
      gitOf,
      starter: this.starter,
    });
    const editor = new SiteEditor({ publisher: this.publisher, gitOf });
    const files = new ContentFiles({ publisher: this.publisher, editor });
    const collections = new Collections(files);
    const comments = new CommentFiles(files);
    const fetchPage = (address: string) => this.fetchPage(address);
    this.hasChecksDue = () => inbox.sitesWithChecksDue().length > 0;
    this.receiver = new WebmentionReceiver({
      sites,
      live,
      releases,
      files,
      collections,
      comments,
      inbox,
      fetchPage,
    });
    this.ownerMail = new OwnerMail({
      sites,
      live,
      news,
      askAuthWomp: (path, request) => this.askAuthWomp(path, request),
      appUrl: APP_URL,
    });
    this.schedule = new Schedule({ sites, releases, publisher: this.publisher, collections });
    const admin = createAdmin({
      sites,
      domains,
      webhooks,
      gitOf,
      registry: new SiteRegistry(sites, folders, keys),
      keys,
      releases,
      live,
      publisher: this.publisher,
      editor,
      files,
      collections,
      media: new MediaLibrary({ publisher: this.publisher, files }),
      fetchPage,
      inbox,
      comments,
      moderation: new Moderation({ live, files, comments, inbox }),
      news,
      config: {
        sitesUrl: SITES_URL,
        signIn: { issuer: 'https://auth.example', clientId: 'sitewomp', appUrl: APP_URL },
      },
      signIn: Object.defineProperty({ ...headerSignIn }, 'connectsWomps', {
        get: () => this.connectsWomps,
      }),
    });
    this.#fetch = byHost({
      appUrl: APP_URL,
      admin: admin.fetch,
      live,
      takeWebmention: webmentionEndpoint({ inbox, receiver: this.receiver }),
    });
    await this.publisher.start();
    for (const name of webhooks.sites()) void this.publisher.update(name);
  }

  /**
   * Leaves the files until the end, because a push in the background can still need them. A build in the
   * background looks for its builder for ever, so the tests run with `--test-force-exit`. Git can still
   * write a file while its folder is removed, so that is tried again.
   */
  stop(): void {
    this.#builder.close();
    process.once('exit', () =>
      rmSync(this.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
    );
  }

  /** Adds a site of Ada's with the repository `remote`, and waits until its files are here. */
  async add({ remote }: Pick<Laptop, 'remote'>, name = BLOG): Promise<void> {
    this.sites.add({ name, owner: personIdOf('ada'), remote });
    mkdirSync(join(this.root, 'data', 'keys'), { recursive: true });
    writeFileSync(`${this.folders.key(name)}.pub`, 'ssh-ed25519 AAAA\n');
    await this.publisher.update(name);
    await this.settled(name);
  }

  site(name = BLOG): Site {
    const site = this.sites.get(name);
    if (site === undefined) throw new Error(`There is no site ${name}`);
    return site;
  }

  write(files: Record<string, string>, name = BLOG): void {
    writeFiles(this.folders.workspace(name), files);
  }

  read(path: string, name = BLOG): string {
    return readFileSync(join(this.folders.workspace(name), path), 'utf8');
  }

  /** Builds what is in the workspace, and waits for that. */
  async build(name = BLOG): Promise<void> {
    this.publisher.publish(name, 'Ada Lovelace');
    await this.settled(name);
  }

  settled(name = BLOG): Promise<void> {
    return until(`${name} is built`, () => !this.publisher.isBusy(this.site(name)));
  }

  /** What a visitor gets at a full address. */
  async visit(address: string, init?: RequestInit): Promise<Response> {
    return this.#fetch(new Request(address, init));
  }

  async page(path = '/'): Promise<string> {
    return (await this.visit(`https://blog.sites.example${path}`)).text();
  }

  /** What Ada, or someone else, gets in the admin. */
  open(path: string, person = 'ada'): Promise<Response> {
    return this.visit(`${APP_URL}${path}`, { headers: { 'x-person': person } });
  }

  /** An agent that Ada, or someone else, connected. */
  async agent(
    scopes: PersonScope[] = ['sitewomp.sites.read', 'sitewomp.sites.write'],
    person = 'ada',
  ): Promise<Agent> {
    const client = new Client({ name: 'test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', APP_URL), {
      requestInit: { headers: { 'x-person': person, 'x-scopes': scopes.join(' ') } },
      fetch: (address, init) => this.visit(String(address), init),
    });
    await client.connect(transport);
    return new Agent(client);
  }

  submit(
    path: string,
    fields: Record<string, string> | FormData = {},
    { person = 'ada', origin = APP_URL } = {},
  ): Promise<Response> {
    return this.visit(`${APP_URL}${path}`, {
      method: 'POST',
      headers: { 'x-person': person, origin },
      body: fields instanceof FormData ? fields : new URLSearchParams(fields),
    });
  }
}

/** Uses the tools of SiteWomp, and gives what they say. */
export class Agent {
  readonly #client: Client;

  constructor(client: Client) {
    this.#client = client;
  }

  async tools(): Promise<string[]> {
    return (await this.#client.listTools()).tools.map(({ name }) => name);
  }

  async use(tool: string, input: Record<string, unknown> = {}): Promise<string[]> {
    const { content } = await this.#client.callTool({ name: tool, arguments: input });
    return content.map((part) => (part.type === 'text' ? part.text : part.type));
  }

  async read(path: string): Promise<{ version: string; text: string | undefined }> {
    const [about = '', text] = await this.use('read_file', { site: BLOG, path });
    const version = /^version: (\S+)/.exec(about)?.[1];
    if (version === undefined) throw new Error(about);
    return { version, text };
  }

  async save(changes: { write?: object[]; delete?: object[] }): Promise<string> {
    return (await this.use('save_files', { site: BLOG, ...changes })).join('\n');
  }
}

/** What a page of an entry or of settings sends without the person seeing it. */
export function hiddenOn(page: string): { version: string; seen: string } {
  const value = (name: string) => {
    const [, text = ''] = new RegExp(`name="${name}"\\s+value="([^"]*)"`).exec(page) ?? [];
    return text
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  };
  return { version: value('version'), seen: value('seen') };
}

/** Waits for something that happens in the background. */
export async function until(what: string, isTrue: () => boolean | Promise<boolean>): Promise<void> {
  const giveUpAt = Date.now() + WAIT_MS;
  while (!(await isTrue())) {
    if (Date.now() > giveUpAt) throw new Error(`Waited too long until ${what}`);
    await delay(10);
  }
}

export function writeFiles(folder: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}
