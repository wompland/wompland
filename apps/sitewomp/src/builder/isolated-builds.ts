import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { chmod, lchown, lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { log } from '@wompland/telemetry';

import { realFolderIn } from '../folders.ts';
import type { BuildOrder, BuildResult } from './build-order.ts';
import { buildResultSchema } from './build-order.ts';
import type { BuildJob } from './build-worker.ts';
import { LogTail } from './log-tail.ts';
import { endEverythingElse } from './run-command.ts';

const run = promisify(execFile);
const WORKER = join(import.meta.dirname, 'build-worker.ts');
/** The user that the code of sites runs as. It owns a site only while that site is built. */
const BUILD_USER = 1001;
/** Longer than the worker gives an install and a build, and shorter than SiteWomp waits. */
const TIMEOUT_MS = 7.5 * 60_000;
const END_TIMEOUT_MS = 10_000;
const MAX_ANSWER_CHARACTERS = 1024 * 1024;
/** Everywhere that the build user can write apart from its site. Nothing there outlives a build. */
const TEMPORARY = ['/tmp', '/var/tmp', '/dev/shm', '/dev/mqueue'];
const HOME = '/tmp/home';

/**
 * Builds sites so that none can reach another. All sites belong to SiteWomp and are closed to others.
 * One site at a time is handed to the build user, and taken back when nothing of that user runs any
 * more. Has to be root in a container of its own, because it ends every other process there.
 */
export class IsolatedBuilds {
  readonly #workspaceDir: string;
  /** The user that SiteWomp runs as. */
  readonly #owner: number;

  private constructor(workspaceDir: string, owner: number) {
    this.#workspaceDir = workspaceDir;
    this.#owner = owner;
  }

  static async open(workspaceDir: string): Promise<IsolatedBuilds> {
    const isInContainer = existsSync('/.dockerenv') || existsSync('/run/.containerenv');
    if (process.getuid?.() !== 0 || !isInContainer) {
      throw new Error('BUILDER_ALONE=1 is only for root in a container; see deploy/compose.yaml.');
    }
    const { uid } = await lstat(workspaceDir);
    if (uid === 0 || uid === BUILD_USER) {
      throw new Error(`${workspaceDir} must belong to the user that SiteWomp runs as.`);
    }
    const builds = new IsolatedBuilds(workspaceDir, uid);
    await builds.#tidy();
    return builds;
  }

  /** Runs one build. Only for one at a time. */
  async build(order: BuildOrder): Promise<BuildResult> {
    await this.#closeAll();
    const folder = await realFolderIn(this.#workspaceDir, order.site);
    try {
      // The folder itself comes first, so that #closeAll sees what was left half handed over.
      await lchown(folder, BUILD_USER, BUILD_USER);
      await giveTo(BUILD_USER, folder);
      return await runWorker({ order, workspaceDir: this.#workspaceDir });
    } finally {
      await this.#tidy();
    }
  }

  /** Leaves nothing of a build but its site, which belongs to SiteWomp again. */
  async #tidy(): Promise<void> {
    try {
      await endAllProcesses();
      await this.#closeAll();
      for (const folder of TEMPORARY) await empty(folder);
      // Shared memory and its like, which outlive the programs that made them. Only their owner may.
      await run('ipcrm', ['--all'], { uid: BUILD_USER, gid: BUILD_USER });
    } catch (error) {
      // The next build could meet what is left of this one. The next start tries again.
      log.error('The builder stops, because it could not tidy up after a build', error);
      process.exit(1);
    }
  }

  /** Takes back every site that the build user has, and closes all of them to it. */
  async #closeAll(): Promise<void> {
    await chmod(this.#workspaceDir, 0o711);
    for (const entry of await readdir(this.#workspaceDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const folder = join(this.#workspaceDir, entry.name);
      if ((await lstat(folder)).uid === BUILD_USER) await giveTo(this.#owner, folder);
      await chmod(folder, 0o700);
    }
  }
}

/** Changes the owner of a folder last, after everything in it. It does not follow symbolic links. */
async function giveTo(user: number, folder: string): Promise<void> {
  await run('chown', ['-R', '-h', '-P', `${user}:${user}`, folder]);
}

/** Uses `find`, because `rm` of Node fails on a million files and on very deep folders. */
async function empty(folder: string): Promise<void> {
  if (existsSync(folder)) await run('find', [folder, '-mindepth', '1', '-delete']);
}

async function endAllProcesses(): Promise<void> {
  const giveUpAt = Date.now() + END_TIMEOUT_MS;
  while (endEverythingElse()) {
    if (Date.now() > giveUpAt) throw new Error('Something of a build does not end.');
    await delay(5);
  }
}

/** The worker is as much in the hands of the site as its build is, so its answer is not trusted. */
async function runWorker(job: BuildJob): Promise<BuildResult> {
  const worker = spawn(process.execPath, [WORKER], {
    uid: BUILD_USER,
    gid: BUILD_USER,
    cwd: '/',
    env: { PATH: process.env.PATH, HOME },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let answer = '';
  const errors = new LogTail();
  worker.stdout.setEncoding('utf8').on('data', (text: string) => {
    if (answer.length <= MAX_ANSWER_CHARACTERS) answer += text;
  });
  worker.stderr.setEncoding('utf8').on('data', (text: string) => errors.add(text));
  // A worker that ends early does not read its order.
  worker.stdin.on('error', () => undefined);
  worker.stdin.end(JSON.stringify(job));
  const closed = once(worker, 'close');
  const timer = setTimeout(endEverythingElse, TIMEOUT_MS);
  await once(worker, 'exit');
  clearTimeout(timer);
  await endAllProcesses();
  await closed;
  const result = parseResult(answer);
  if (result !== undefined) return result;
  log.warn(`The build of ${job.order.site} ended without an answer. ${errors.toString()}`);
  return { works: false, log: 'The build was stopped. It may need too much memory.' };
}

function parseResult(answer: string): BuildResult | undefined {
  try {
    return buildResultSchema.parse(JSON.parse(answer));
  } catch {
    return undefined;
  }
}
