import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { realFolderIn } from '../folders.ts';
import { SiteProblem } from '../site-problem.ts';
import type { BuildOrder, BuildResult } from './build-order.ts';
import { LogTail } from './log-tail.ts';
import { runCommand, type EndProcesses } from './run-command.ts';

const INSTALL_TIMEOUT_MS = 5 * 60_000;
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
      const install = {
        line: 'npm ci --no-audit --no-fund',
        folder,
        timeoutMs: INSTALL_TIMEOUT_MS,
      };
      if (!(await runCommand(install, log, end))) return { works: false, log: log.toString() };
      await mkdir(join(folder, 'node_modules'), { recursive: true });
      await writeFile(join(folder, INSTALLED), packages);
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

/** Changes with package.json and the lockfile, and with the Node.js that packages were installed for. */
async function packagesOf(folder: string): Promise<string> {
  const lockfile = await readText(join(folder, 'package-lock.json'));
  if (lockfile === undefined) {
    throw new SiteProblem(
      'The site has no package-lock.json. Run npm install on your computer, and commit the file.',
    );
  }
  const manifest = await readText(join(folder, 'package.json'));
  return createHash('sha256').update(`${process.version}\n${manifest}\n${lockfile}`).digest('hex');
}

/** So that pages of deleted files do not stay online. */
async function removeOutput(folder: string, output: string): Promise<void> {
  const parent = await realFolderIn(folder, dirname(output)).catch(() => undefined);
  if (parent !== undefined) await rm(join(folder, output), { recursive: true, force: true });
}

const readText = (path: string) => readFile(path, 'utf8').catch(() => undefined);
