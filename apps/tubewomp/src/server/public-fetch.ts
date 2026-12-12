import { lookup } from 'node:dns';
import type { LookupFunction } from 'node:net';
import { BlockList, isIP, isIPv4 } from 'node:net';
import { Agent, buildConnector } from 'undici';

/** IPv4 ranges that are not on the public internet (IANA's special-purpose registry). */
const SPECIAL_IPV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  SPECIAL_IPV4.addSubnet(network, prefix, 'ipv4');
}

/** Public IPv6 addresses are all in 2000::/3, which leaves out IPv4-mapped, unique local and link-local ones. */
const GLOBAL_IPV6 = new BlockList();
GLOBAL_IPV6.addSubnet('2000::', 3, 'ipv6');

/** Parts of 2000::/3 that are reserved, or that carry an IPv4 address inside (Teredo and 6to4). */
const SPECIAL_IPV6 = new BlockList();
SPECIAL_IPV6.addSubnet('2001::', 23, 'ipv6');
SPECIAL_IPV6.addSubnet('2001:db8::', 32, 'ipv6');
SPECIAL_IPV6.addSubnet('2002::', 16, 'ipv6');
SPECIAL_IPV6.addSubnet('3fff::', 20, 'ipv6');

export function isPublicAddress(address: string): boolean {
  if (isIPv4(address)) return !SPECIAL_IPV4.check(address, 'ipv4');
  return GLOBAL_IPV6.check(address, 'ipv6') && !SPECIAL_IPV6.check(address, 'ipv6');
}

/**
 * A fetch that reaches only the public internet, for URLs that people supply.
 * It checks each connection's address rather than the URL, so neither a
 * redirect nor a name that resolves to a private address gets past it.
 */
export function publicFetch(isAllowed = isPublicAddress): typeof globalThis.fetch {
  const connect = buildConnector({ lookup: lookupAllowed(isAllowed) });
  const dispatcher = new Agent({
    connect(options, callback) {
      // Node connects to a literal address without calling lookup.
      const host = options.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) !== 0 && !isAllowed(host)) {
        callback(notPublic(host), null);
        return;
      }
      connect(options, callback);
    },
  });
  // Node's fetch takes a dispatcher, which the DOM's RequestInit type leaves out.
  return (input, init) => fetch(input, { ...init, dispatcher } as RequestInit);
}

/** Resolves a name to its allowed addresses, so the one checked is the one connected to. */
function lookupAllowed(isAllowed: (address: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error !== null) {
        callback(error, []);
        return;
      }
      const allowed = addresses.filter(({ address }) => isAllowed(address));
      const [first] = allowed;
      if (first === undefined) callback(notPublic(hostname), []);
      else if (options.all === true) callback(null, allowed);
      else callback(null, first.address, first.family);
    });
  };
}

function notPublic(host: string): Error {
  return new Error(`${host} is not on the public internet`);
}
