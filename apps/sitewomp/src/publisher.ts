import { setTimeout as delay } from 'node:timers/promises';
import { log } from '@wompland/telemetry';

import type { Builder } from './builder/builder.ts';
import type { Sites } from './db/sites.ts';
import { realFolderIn, refuseNestedRepository, type Folders } from './folders.ts';
import type { SiteGit } from './git.ts';
import type { LiveSites } from './live-sites.ts';
import type { Releases } from './releases.ts';
import { outputOf, readSiteConfig, USUAL_OUTPUT } from './site-config.ts';
import { SiteProblem } from './site-problem.ts';
import type { ReleaseId, Site, SiteName } from './site.ts';
import { configureStarter, type Starter } from './starter.ts';
import { Turns, TurnsByName } from './turns.ts';

const POLL_MS = 100;

export interface PublisherDeps {
  sites: Sites;
  folders: Folders;
  releases: Releases;
  live: LiveSites;
  builder: Builder;
  gitOf: (site: Site) => SiteGit;
  starter: Starter;
}

/** Takes each save live, and then to the repository. */
export class Publisher {
  readonly #deps: PublisherDeps;
  /** Everything that touches the workspace of a site, so that its build never runs while SiteWomp does. */
  readonly #workspaces = new TurnsByName<SiteName>();
  /** Everything that talks to a repository. Going live never waits for it. */
  readonly #remotes = new Turns();
  /** Everything that changes which release is live. It is short, so going back never waits for a build. */
  readonly #switches = new Turns();
  readonly #updating = new Set<SiteName>();
  /** Sites that someone wanted to update during an update, which may have looked too early. */
  readonly #toUpdateAgain = new Set<SiteName>();
  /** Sites that the builder has, or may still have from before a restart. */
  readonly #atBuilder = new Set<SiteName>();
  #isWorking = false;

  constructor(deps: PublisherDeps) {
    this.#deps = deps;
  }

  /** Shows every site as it was, and finishes what a restart cut short. */
  async start(): Promise<void> {
    const { sites, releases, live, builder, gitOf } = this.#deps;
    for (const { name, liveRelease } of sites.all()) {
      if (liveRelease === undefined) continue;
      try {
        live.show(name, await releases.files(name, liveRelease));
      } catch (error) {
        log.error(`The release ${liveRelease} of ${name} cannot be shown`, error);
      }
    }
    for (const site of sites.all()) await gitOf(site).unlock();
    // A build from before a restart can still run, and nothing may touch its workspace until it ends.
    const idle = builder
      .idle()
      .catch((error: unknown) => log.error('The builder did not say when it is idle', error));
    for (const { name } of sites.all())
      void this.#workspaces.take(name, () => this.#withBuilder(name, idle));
    void this.#work();
    for (const site of sites.all()) void this.#push(site.name);
  }

  /** Whether a build or an update is still to come or to end. Until then the files are not at hand. */
  isBusy({ name, savedAt, builtAt }: Site): boolean {
    return savedAt > builtAt || this.#updating.has(name) || this.#atBuilder.has(name);
  }

  /** The site once nothing is left to build, or as it is after `withinMs`. */
  async settled(name: SiteName, withinMs: number): Promise<Site | undefined> {
    const giveUpAt = Date.now() + withinMs;
    for (;;) {
      const site = this.#deps.sites.get(name);
      if (site === undefined || !this.isBusy(site) || Date.now() >= giveUpAt) return site;
      await delay(POLL_MS);
    }
  }

  /** Runs `work` in the folder of a site. The site is not built until it is done. */
  withWorkspace<T>(site: Site, work: (folder: string) => Promise<T>): Promise<T> {
    return this.#workspaces.take(site.name, async () => work(await this.#workspaceOf(site)));
  }

  /** Builds what is in the workspace. `author` is whose changes those are, if there are any. */
  publish(site: SiteName, author?: string): void {
    this.#deps.sites.markSaved(site, author);
    void this.#work();
  }

  /** Builds what is on the server, as it is. Before a site has its first files there is nothing to build. */
  buildAgain({ name, savedAt }: Site, author: string): void {
    if (savedAt > 0) this.publish(name, author);
  }

  /** Updates the site after a push to its repository, unless that brought only what the site has. */
  async takePush(name: SiteName, newest: string): Promise<void> {
    const site = this.#deps.sites.get(name);
    if (site === undefined) return;
    // Such as a push of SiteWomp itself. A site with a problem looks again, because that may be over.
    if (site.syncProblem === undefined && (await this.#deps.gitOf(site).has(newest))) return;
    await this.update(name);
  }

  /**
   * Brings in what was pushed to the repository from elsewhere, and publishes that. During another
   * update it returns at once, and one more follows.
   */
  async update(name: SiteName): Promise<void> {
    if (await this.#whileUpdating(name, () => this.#bringIn(name))) await this.#push(name);
  }

  /** Gives a site whose repository is empty the files of the starter, and publishes them. */
  async startFromStarter(name: SiteName): Promise<void> {
    await this.#whileUpdating(name, async () => {
      await this.#pushStarter(name);
      await this.#bringIn(name);
    });
  }

  /** Shows an earlier release. The files of the site stay as they are. */
  async rollBack(name: SiteName, release: ReleaseId): Promise<void> {
    const { sites, releases, live } = this.#deps;
    await this.#switches.take(async () => {
      const files = await releases.files(name, release);
      sites.goBackTo(name, release);
      live.show(name, files);
    });
  }

  async #withBuilder(name: SiteName, work: Promise<void>): Promise<void> {
    this.#atBuilder.add(name);
    try {
      await work;
    } finally {
      this.#atBuilder.delete(name);
    }
  }

  /** Builds and commits until nothing is left to do, one at a time. Whoever saves need not wait. */
  async #work(): Promise<void> {
    if (this.#isWorking) return;
    this.#isWorking = true;
    const { sites } = this.#deps;
    try {
      for (;;) {
        const toBuild = sites.nextToBuild();
        const toCommit = toBuild === undefined ? sites.nextToCommit() : undefined;
        if (toBuild !== undefined) {
          const { name } = toBuild;
          await this.#workspaces.take(name, () => this.#withBuilder(name, this.#build(name)));
        } else if (toCommit !== undefined) await this.#commit(toCommit.name);
        else return;
      }
    } finally {
      this.#isWorking = false;
    }
  }

  async #build(name: SiteName): Promise<void> {
    const { sites, folders, builder } = this.#deps;
    // A save that had its turn before this one is in this build too.
    const site = sites.get(name);
    if (site === undefined) return;
    try {
      const { build, output } = await this.#configOf(site);
      const result = await builder.build({ site: site.name, build, output });
      if (!result.works) return sites.buildFailed(site, result.log);
      await this.#switches.take(() => this.#release(site, output));
    } catch (error) {
      if (!(error instanceof SiteProblem)) {
        log.error(`${site.name} could not be built in ${folders.workspace(site.name)}`, error);
      }
      sites.buildFailed(site, messageOf(error));
    }
  }

  async #release(site: Site, output: string): Promise<void> {
    const { sites, releases, live } = this.#deps;
    const release = await releases.add(site.name, output);
    const files = await releases.files(site.name, release);
    if (!sites.buildWorked(site, release)) return;
    live.show(site.name, files);
    log.info(`${site.name} is live ${Date.now() - site.savedAt} ms after the save`);
    await releases.prune(site.name, release);
  }

  async #commit(name: SiteName): Promise<void> {
    const { sites, gitOf } = this.#deps;
    try {
      await this.#workspaces.take(name, async () => {
        // A save that had its turn before this one needs its build first.
        const site = sites.ifNeedsCommit(name);
        if (site === undefined) return;
        const { output } = await this.#configOf(site);
        await refuseNestedRepository(await this.#workspaceOf(site));
        await gitOf(site).commit(site.uncommittedBy.join(', '), output);
        sites.committed(site);
      });
    } catch (error) {
      this.#keepProblem(name, error);
      return;
    }
    void this.#push(name);
  }

  /**
   * Sends what the repository does not have. If it has newer commits, those come in first. A site with
   * a problem looks at its repository even with nothing to send, because the problem may be over.
   */
  async #push(name: SiteName): Promise<void> {
    const site = this.#deps.sites.get(name);
    if (site === undefined) return;
    const git = this.#deps.gitOf(site);
    try {
      if (!(await git.hasFiles())) return;
      if (site.syncProblem === undefined && !(await git.isAhead())) return;
      await this.#remotes.take(async () => {
        await git.fetch();
        if (await git.isBehind()) return;
        await git.push();
        // A commit that was refused during the push has a problem of its own.
        const { sites } = this.#deps;
        if (sites.get(name)?.syncProblem === site.syncProblem) sites.setSyncProblem(name, null);
      });
      if (await git.isBehind()) await this.update(name);
    } catch (error) {
      this.#keepProblem(name, error);
    }
  }

  /** Whether `work` came to its end. The page of the site says why it did not. */
  async #whileUpdating(name: SiteName, work: () => Promise<void>): Promise<boolean> {
    if (this.#updating.has(name)) {
      this.#toUpdateAgain.add(name);
      return false;
    }
    this.#updating.add(name);
    try {
      this.#deps.sites.setSyncProblem(name, null);
      await work();
      return true;
    } catch (error) {
      this.#keepProblem(name, error);
      return false;
    } finally {
      this.#updating.delete(name);
      void this.#work();
      if (this.#toUpdateAgain.delete(name)) void this.update(name);
    }
  }

  async #pushStarter(name: SiteName): Promise<void> {
    const { sites, gitOf, starter, live } = this.#deps;
    const site = sites.get(name);
    if (site === undefined) return;
    const configure = async () =>
      configureStarter(await this.#workspaceOf(site), live.ownAddressOf(name));
    await this.#workspaces.take(name, () =>
      gitOf(site).pushStarter(starter, USUAL_OUTPUT, configure),
    );
  }

  async #bringIn(name: SiteName): Promise<void> {
    const { sites, gitOf } = this.#deps;
    const site = sites.get(name);
    if (site === undefined) return;
    const git = gitOf(site);
    await this.#remotes.take(() => git.fetch());
    if (!(await git.isBehind())) return;
    // Before the files change, so that a crash still leads to a build. The mark after that is for a
    // build that started in between.
    const willChange = () => sites.markSaved(name);
    await this.#workspaces.take(name, async () => {
      let hasEdits = false;
      if (await git.hasFiles()) {
        // A site that cannot say what its output is can still get the change that repairs it.
        const workspace = await this.#workspaceOf(site);
        const output = await outputOf(workspace);
        await refuseNestedRepository(workspace);
        hasEdits = await git.bringIn(output, willChange);
      } else {
        await git.bringIn(USUAL_OUTPUT, willChange);
      }
      // Someone changed files over SSH and did not build them. Those get a commit too.
      const isNobodys = hasEdits && site.uncommittedBy.length === 0;
      sites.markSaved(name, isNobodys ? 'SiteWomp' : undefined);
    });
  }

  #workspaceOf({ name }: Site): Promise<string> {
    return realFolderIn(this.#deps.folders.workspace(name));
  }

  async #configOf(site: Site) {
    return readSiteConfig(await this.#workspaceOf(site));
  }

  #keepProblem(name: SiteName, error: unknown): void {
    if (!(error instanceof SiteProblem)) log.error(`${name} and its repository differ`, error);
    this.#deps.sites.setSyncProblem(name, messageOf(error));
  }
}

/** What the person can do something with. Other errors are in the log, and can name files of SiteWomp. */
function messageOf(error: unknown): string {
  if (error instanceof SiteProblem) return error.message;
  const { stderr } = error as { stderr?: unknown };
  return typeof stderr === 'string' && stderr !== '' ? stderr.trim() : 'SiteWomp had a problem.';
}
