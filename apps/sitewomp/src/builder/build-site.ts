import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { realFolderIn } from '../folders.ts';
import { SiteProblem } from '../site-problem.ts';
import type { BuildOrder, BuildResult } from './build-order.ts';
import { LogTail } from './log-tail.ts';
import { runCommand, type EndProcesses, type Log } from './run-command.ts';

const INSTALL_TIMEOUT_MS = 5 * 60_000;
/** The first thing that `npm ci` prints then, before it has changed anything. */
const LOCKFILE_DOES_NOT_FIT = 'npm error code EUSAGE';
const BUILD_TIMEOUT_MS = 2 * 60_000;
/** In node_modules, so that whoever deletes that folder gets a new install. */
const INSTALLED = join('node_modules', '.sitewomp-installed');

export interface BuilderOptions {
  workspaceDir: string;
  end: EndProcesses;
}

/** Builds a site in its workspace, after installing its packages if they changed. */
export async function buildSite(
  { site, build, output }: BuildOrder,
  { workspaceDir, end }: BuilderOptions,
): Promise<BuildResult> {
  const log = new LogTail();
  try {
    const folder = await realFolderIn(join(workspaceDir, site));
    const packages = await packagesOf(folder);
    if (packages !== (await readText(join(folder, INSTALLED)))) {
      if (!(await install(folder, log, end))) return { works: false, log: log.toString() };
      await mkdir(join(folder, 'node_modules'), { recursive: true });
      await writeFile(join(folder, INSTALLED), await packagesOf(folder));
    }
    await removeOutput(folder, output);
    const command = { line: build, folder, timeoutMs: BUILD_TIMEOUT_MS };
    return { works: await runCommand(command, log, end), log: log.toString() };
  } catch (error) {
    if (!(error instanceof SiteProblem)) throw error;
    log.add(error.message);
    return { works: false, log: log.toString() };
  }
}

/**
 * Installs what the lockfile says. When that does not fit package.json, npm first brings it up to
 * date, because an agent that changes package.json has no npm to do that with. It does so only then,
 * because npm install also rewrites a lockfile that fits.
 */
async function install(folder: string, log: LogTail, end: EndProcesses): Promise<boolean> {
  const giveUpAt = Date.now() + INSTALL_TIMEOUT_MS;
  const run = (line: string, to: Log) =>
    runCommand({ line, folder, timeoutMs: giveUpAt - Date.now() }, to, end);
  const cleanLog = new LogTail();
  let fits = true;
  const works = await run('npm ci --no-audit --no-fund', {
    add: (text) => {
      if (text.includes(LOCKFILE_DOES_NOT_FIT)) fits = false;
      cleanLog.add(text);
    },
  });
  if (!works && !fits) return run('npm install --no-audit --no-fund', log);
  log.add(`${cleanLog.toString()}\n`);
  return works;
}

/** Changes with package.json and the lockfile, and with the Node.js that packages were installed for. */
async function packagesOf(folder: string): Promise<string> {
  const lockfile = await readText(join(folder, 'package-lock.json'));
  const manifest = await readText(join(folder, 'package.json'));
  if (manifest === undefined) throw new SiteProblem('The site has no package.json.');
  return createHash('sha256').update(`${process.version}\n${manifest}\n${lockfile}`).digest('hex');
}

/** So that pages of deleted files do not stay online. */
async function removeOutput(folder: string, output: string): Promise<void> {
  const parent = await realFolderIn(folder, dirname(output)).catch(() => undefined);
  if (parent !== undefined) await rm(join(folder, output), { recursive: true, force: true });
}

const readText = (path: string) => readFile(path, 'utf8').catch(() => undefined);
