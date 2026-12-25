import { spawn } from 'node:child_process';
import { once } from 'node:events';

/** Where the output of a command goes. */
export interface Log {
  add: (text: string) => void;
}

export interface Command {
  line: string;
  folder: string;
  timeoutMs: number;
}

/** Ends whatever a command left running, given the process that ran it. */
export type EndProcesses = (pid: number) => unknown;

/** Ends the command's process group. A process that left the group goes on. */
export const endGroup = (pid: number) => endAll(-pid);

/**
 * Ends every process that this user may end, but this one and the container's first. That gets those
 * that left their group too. Only for a builder that is alone in its container. False when
 * there was none.
 */
export const endEverythingElse = () => endAll(-1);

function endAll(target: number): boolean {
  try {
    return process.kill(target, 'SIGKILL');
  } catch (error) {
    // Nothing is left to end. macOS says EPERM when the last process of a group has just ended.
    const { code = '' } = error as NodeJS.ErrnoException;
    if (!['ESRCH', 'EPERM'].includes(code)) throw error;
    return false;
  }
}

/** Runs a command to its end, and nothing of it runs after that. Gives whether it worked. */
export async function runCommand(
  { line, folder, timeoutMs }: Command,
  log: Log,
  end: EndProcesses,
): Promise<boolean> {
  log.add(`$ ${line}\n`);
  const child = spawn('sh', ['-c', line], {
    cwd: folder,
    env: buildEnvironment(),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => log.add(text));
  }
  const closed = once(child, 'close');
  const { pid } = child;
  if (pid === undefined) return closed.then(() => false);
  let isLate = false;
  const timer = setTimeout(() => {
    isLate = true;
    end(pid);
  }, timeoutMs);
  const [exitCode] = (await once(child, 'exit')) as [number | null];
  clearTimeout(timer);
  end(pid);
  await closed;
  if (isLate)
    log.add(
      `\nStopped, because it took longer than ${Math.round(timeoutMs / 100) / 10} seconds.\n`,
    );
  else if (exitCode !== 0) log.add(`\nIt ended with exit code ${exitCode}.\n`);
  return exitCode === 0 && !isLate;
}

/**
 * Only what a build needs. NODE_ENV stays out, because npm then leaves out what builds the site.
 * Puppeteer is a part of some plugins, and downloads a Chrome that cannot run in this container.
 */
function buildEnvironment(): NodeJS.ProcessEnv {
  const { PATH, HOME } = process.env;
  return { PATH, HOME, LANG: 'C.UTF-8', CI: 'true', NO_COLOR: '1', PUPPETEER_SKIP_DOWNLOAD: '1' };
}
