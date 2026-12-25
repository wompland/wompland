import { networkInterfaces } from 'node:os';
import type { Http2Bindings, HttpBindings } from '@hono/node-server';

type Bindings = HttpBindings | Http2Bindings;
type Fetch = (request: Request, env: Bindings) => Response | Promise<Response>;

/** Answers only callers on other machines than this one. */
export function refuseOwn(fetch: Fetch): Fetch {
  return (request, env) =>
    isOwnAddress(env.incoming.socket.remoteAddress)
      ? new Response('Only SiteWomp may ask.', { status: 403 })
      : fetch(request, env);
}

/** Whether an IPv4 address is of this machine, so that the caller runs here too. */
export function isOwnAddress(address: string | undefined): boolean {
  if (address === undefined || address.startsWith('127.')) return true;
  const own = Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []);
  return own.some((candidate) => candidate.address === address);
}
