import { once } from 'node:events';
import { request, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';

import { buildResultSchema, type BuildOrder, type BuildResult } from './build-order.ts';

/** Longer than an install and a build may take together. */
const TIMEOUT_MS = 8 * 60_000;
/** Both containers start at the same time, and the builder can be the later one. */
const START_TIMEOUT_MS = 30_000;
const RETRY_MS = 500;

export type Builder = (order: BuildOrder) => Promise<BuildResult>;

/** The builder at `address`, in the other container. */
export function remoteBuilder(address: string): Builder {
  return async (order) => {
    const giveUpAt = Date.now() + START_TIMEOUT_MS;
    for (;;) {
      try {
        return await ask(address, order);
      } catch (error) {
        if (!isNotThere(error) || Date.now() > giveUpAt) throw error;
        await delay(RETRY_MS);
      }
    }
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

function isNotThere(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  return code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EAI_AGAIN';
}
