import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { Server } from 'node:net';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';

export type AppName =
  'authwomp' | 'opmlwomp' | 'pinwomp' | 'readerwomp' | 'riverwomp' | 'sitewomp' | 'tubewomp';

const APPS = resolve(import.meta.dirname, '../../../apps');
const ENTRY: Record<AppName, string> = {
  authwomp: 'src/main.ts',
  opmlwomp: 'src/index.ts',
  pinwomp: 'src/index.ts',
  readerwomp: 'src/index.ts',
  riverwomp: 'src/index.ts',
  sitewomp: 'src/index.ts',
  tubewomp: 'src/main.ts',
};
const START_TIMEOUT_MS = 30_000;
const POLL_MS = 50;

const FIRST_PORT = 10_000;
const PORTS_PER_BLOCK = 100;
const BLOCKS = 200;

/**
 * Each test file runs in a process of its own and has a block of ports to itself. They are below
 * those that a system gives out by itself, which another process could get before the app starts.
 */
let nextPort = (await claimBlock(process.pid % BLOCKS)) + 1;

/** An address on this machine that nothing listens at. An app needs its own before it starts. */
export async function freeAddress(): Promise<string> {
  const port = nextPort++;
  const server = await listenAt(port);
  if (server === undefined) return freeAddress();
  server.close();
  await once(server, 'close');
  return `http://localhost:${port}`;
}

/**
 * Listens at the first port of a block until this process ends, which keeps other test files out of
 * the block. Takes the next one when another file has it. Returns that first port.
 */
async function claimBlock(block: number): Promise<number> {
  const port = FIRST_PORT + block * PORTS_PER_BLOCK;
  const claim = await listenAt(port);
  if (claim === undefined) return claimBlock((block + 1) % BLOCKS);
  claim.unref();
  return port;
}

/** Undefined when something else listens there. */
async function listenAt(port: number): Promise<Server | undefined> {
  const server = createServer().listen(port);
  try {
    await once(server, 'listening');
    return server;
  } catch {
    return undefined;
  }
}

export interface ScriptResult {
  exitCode: number | null;
  output: string;
  errors: string;
}

/** An app of this repository in a process of its own, with only the settings it is given. */
export class RunningApp {
  readonly address: string;
  readonly #name: AppName;
  readonly #settings: Record<string, string>;
  readonly #process: ChildProcess;
  #output = '';

  private constructor(name: AppName, address: string, settings: Record<string, string>) {
    this.address = address;
    this.#name = name;
    this.#settings = settings;
    this.#process = spawn(process.execPath, [ENTRY[name]], {
      cwd: resolve(APPS, name),
      env: { PORT: new URL(address).port, ...settings },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [this.#process.stdout, this.#process.stderr]) {
      stream?.on('data', (chunk: Buffer) => (this.#output += chunk.toString()));
    }
  }

  /** Starts the app and waits until it answers. */
  static async start(
    name: AppName,
    address: string,
    settings: Record<string, string>,
  ): Promise<RunningApp> {
    const app = new RunningApp(name, address, settings);
    await app.#answers();
    return app;
  }

  /** Runs a script of the app beside it, with the same settings, as `docker compose exec` does. */
  async run(script: string): Promise<ScriptResult> {
    const running = spawn(process.execPath, [script], {
      cwd: resolve(APPS, this.#name),
      env: this.#settings,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const [output, errors] = await Promise.all([
      text(running.stdout),
      text(running.stderr),
      once(running, 'exit'),
    ]);
    return { exitCode: running.exitCode, output, errors };
  }

  /** Everything the app has logged. */
  get output(): string {
    return this.#output;
  }

  /** Asks the app to stop, as `docker compose down` does, and answers with its exit code. */
  async shutDown(): Promise<number | null> {
    const exit = once(this.#process, 'exit');
    this.#process.kill('SIGTERM');
    await exit;
    return this.#process.exitCode;
  }

  async stop(): Promise<void> {
    if (this.#hasExited) return;
    const exit = once(this.#process, 'exit');
    this.#process.kill('SIGKILL');
    await exit;
  }

  get #hasExited(): boolean {
    return this.#process.exitCode !== null || this.#process.signalCode !== null;
  }

  async #answers(): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!this.#hasExited && Date.now() < deadline) {
      try {
        await fetch(this.address, { redirect: 'manual' });
        return;
      } catch {
        await delay(POLL_MS);
      }
    }
    await this.stop();
    throw new Error(`${this.#name} did not start:\n${this.#output}`);
  }
}
