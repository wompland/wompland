import { once } from 'node:events';
import { request, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { log } from '@wompland/telemetry';

import { SiteProblem } from '../site-problem.ts';
import { buildResultSchema, type BuildOrder, type BuildResult } from './build-order.ts';

/** Longer than an install and a build may take together. */
const TIMEOUT_MS = 8 * 60_000;
const RETRY_MS = 500;
/** Half a minute, which is longer than a deploy takes. */
const TRIES_BEFORE_WARNING = 60;
/** A build can use up the memory of the container and take the builder with it, each time again. */
const MAX_LOST_BUILDS = 3;
const NOT_THERE = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ETIMEDOUT'];

export type Builder = (order: BuildOrder) => Promise<BuildResult>;

/**
 * The builder at `address`, in the other container. It waits for a builder that is not there, such
 * as during a deploy, and starts a build again that a restart of the builder cut off.
 */
export function remoteBuilder(address: string): Builder {
  return async (order) => {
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
}

/** Uses node:http, because fetch gives up on an answer that takes more than five minutes. */
async function ask(address: string, order: BuildOrder): Promise<BuildResult> {
  const call = request(new URL('/builds', address), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  call.end(JSON.stringify(order));
  const [response] = (await once(call, 'response')) as [IncomingMessage];
  const body = await text(response);
  if (response.statusCode !== 200) throw new Error(`The builder answered ${response.statusCode}`);
  return buildResultSchema.parse(JSON.parse(body));
}
