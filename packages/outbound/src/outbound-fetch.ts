import { lookup, type LookupAddress, type LookupAllOptions } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, buildConnector, fetch as undiciFetch } from 'undici';

import { isPrivateAddress } from './addresses.ts';

/** Returns true for an address to refuse. */
export type AddressPolicy = (ip: string) => boolean;

export type OutboundFetch = (url: string, init?: RequestInit) => Promise<Response>;

let guarded: OutboundFetch | undefined;
let open: OutboundFetch | undefined;

/**
 * Public addresses only, unless the operator opts out for local development. The
 * dispatcher is explicit, so proxy environment variables are ignored on purpose: a
 * proxy would connect on the womp's behalf and the address check would never run.
 */
export function outboundFetchFor(config: { allowPrivateNetworks: boolean }): OutboundFetch {
  if (config.allowPrivateNetworks) return (open ??= createOutboundFetch(() => false));
  return (guarded ??= createOutboundFetch(isPrivateAddress));
}

/**
 * A fetch that checks every address it connects to, after DNS and on every redirect
 * hop. Checking the URL up front would miss a public name that resolves to an internal
 * address, and a public URL that redirects to one.
 */
export function createOutboundFetch(isBlocked: AddressPolicy): OutboundFetch {
  const dispatcher = new Agent({ connect: guardedConnector(isBlocked) });
  // undici's fetch types differ from the DOM lib's only in name; the objects are the same.
  // This package has no DOM lib, so only a project that does, such as RiverWomp's client
  // tests, needs the assertion.
  return (url, init) =>
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    undiciFetch(url, { ...(init as object), dispatcher }) as unknown as Promise<Response>;
}

/** The reason a request failed: undici wraps the real error as the cause of "fetch failed". */
export function describeNetworkError(err: unknown): string {
  const { cause, message } = err as Error & {
    cause?: { code?: string; message?: string };
  };
  return cause?.code ?? cause?.message ?? message;
}

function guardedConnector(isBlocked: AddressPolicy): buildConnector.connector {
  const options = { lookup: guardedLookup(isBlocked) } as buildConnector.BuildOptions;
  const connect = buildConnector(options);
  return (target, callback) => {
    const host = target.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && isBlocked(host)) {
      callback(refusal(host, host), null);
      return;
    }
    connect(target, callback);
  };
}

type LookupCallback = (
  err: Error | null,
  address?: string | LookupAddress[],
  family?: number,
) => void;

/** DNS lookup that fails when any resolved address is blocked. */
function guardedLookup(isBlocked: AddressPolicy) {
  return (hostname: string, options: Partial<LookupAllOptions>, callback: LookupCallback) => {
    lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err);
      const blocked = addresses.find((a) => isBlocked(a.address));
      if (blocked) return callback(refusal(hostname, blocked.address));
      if (options.all) return callback(null, addresses);
      const [first] = addresses;
      return callback(null, first?.address, first?.family);
    });
  };
}

function refusal(host: string, address: string): Error {
  const target = host === address ? address : `${host} (${address})`;
  return new Error(`Refused to connect to ${target}: private address`);
}
