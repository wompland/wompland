import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { realFolderIn } from '../folders.ts';
import { SiteProblem } from '../site-problem.ts';
import type { BuildOrder, BuildResult } from './build-order.ts';
import { LogTail } from './log-tail.ts';
import { runCommand, type EndProcesses } from './run-command.ts';

const INSTALL_TIMEOUT_MS = 5 * 60_000;
/** What `npm ci` prints before it has changed anything. */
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
 * Installs what the lockfile says. When that is missing or does not fit package.json, npm first
 * brings it up to date, because an agent that changes package.json has no npm to do that with.
 */
async function install(folder: string, log: LogTail, end: EndProcesses): Promise<boolean> {
  const run = (line: string, to: LogTail) =>
    runCommand({ line, folder, timeoutMs: INSTALL_TIMEOUT_MS }, to, end);
  const firstLog = new LogTail();
  const works = await run('npm ci --no-audit --no-fund', firstLog);
  if (!works && firstLog.toString().includes(LOCKFILE_DOES_NOT_FIT)) {
    return run('npm install --no-audit --no-fund', log);
  }
  log.add(`${firstLog.toString()}\n`);
  return works;
}

/** Changes with package.json and the lockfile, and with the Node.js that packages were installed for. */
async function packagesOf(folder: string): Promise<string> {
  const lockfile = await readText(join(folder, 'package-lock.json'));
  const manifest = await readText(join(folder, 'package.json'));
  return createHash('sha256').update(`${process.version}\n${manifest}\n${lockfile}`).digest('hex');
}

/** So that pages of deleted files do not stay online. */
async function removeOutput(folder: string, output: string): Promise<void> {
  const parent = await realFolderIn(folder, dirname(output)).catch(() => undefined);
  if (parent !== undefined) await rm(join(folder, output), { recursive: true, force: true });
}

const readText = (path: string) => readFile(path, 'utf8').catch(() => undefined);
