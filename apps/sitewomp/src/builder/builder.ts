import { once } from 'node:events';
import { request, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { log } from '@wompland/telemetry';

import { SiteProblem } from '../site-problem.ts';
import { buildResultSchema, type BuildOrder, type BuildResult } from './build-order.ts';

/** Longer than an install and a build may take together, so no code of a site runs after it. */
const TIMEOUT_MS = 8 * 60_000;
const RETRY_MS = 500;
/** Half a minute, which is longer than a deploy takes. */
const TRIES_BEFORE_WARNING = 60;
/** A build can use up the memory of the container and take the builder with it, each time again. */
const MAX_LOST_BUILDS = 3;
const NOT_THERE = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ETIMEDOUT'];

export interface Builder {
  build: (order: BuildOrder) => Promise<BuildResult>;
  /** Ends when no build runs. */
  idle: () => Promise<void>;
}

/**
 * The builder at `address`, in the other container. It waits for a builder that is not there, such
 * as during a deploy, and starts a build again that a restart of the builder cut off.
 */
export function remoteBuilder(address: string): Builder {
  const build = async (order: BuildOrder) => {
    let tries = 0;
    let lostBuilds = 0;
    while (lostBuilds < MAX_LOST_BUILDS) {
      try {
        return await ask(address, order);
      } catch (error) {
        const { code = '' } = error as NodeJS.ErrnoException;
        if (code === 'ECONNRESET') lostBuilds++;
        else if (!NOT_THERE.includes(code)) throw error;
        if (++tries === TRIES_BEFORE_WARNING) {
          log.error(`No site can be built, because the builder at ${address} is away`, error);
        }
        await delay(RETRY_MS);
      }
    }
    throw new SiteProblem(
      `The builder stopped ${MAX_LOST_BUILDS} times during this build. It may need too much memory.`,
    );
  };
  const idle = async () => {
    try {
      await send(address, 'GET', '/idle');
    } catch (error) {
      const { code = '' } = error as NodeJS.ErrnoException;
      // No build runs in a builder that is not there, because it ends with its container.
      if (code !== 'ECONNRESET' && !NOT_THERE.includes(code)) throw error;
    }
  };
  return { build, idle };
}

async function ask(address: string, order: BuildOrder): Promise<BuildResult> {
  const answer = await send(address, 'POST', '/builds', JSON.stringify(order));
  return buildResultSchema.parse(JSON.parse(answer));
}

/** Uses node:http, because fetch gives up on an answer that takes more than five minutes. */
async function send(address: string, method: string, path: string, content = ''): Promise<string> {
  const call = request(new URL(path, address), {
    method,
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  call.end(content);
  const [response] = (await once(call, 'response')) as [IncomingMessage];
  const body = await text(response);
  if (response.statusCode !== 200) throw new Error(`The builder answered ${response.statusCode}`);
  return body;
}
