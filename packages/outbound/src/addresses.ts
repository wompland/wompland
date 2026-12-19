import { BlockList, isIP } from 'node:net';

/** Loopback, private, link-local, CGNAT, documentation, benchmarking, multicast, reserved. */
const PRIVATE_V4: [string, number][] = [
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
];

/**
 * Unspecified, loopback, discard, benchmarking, ORCHID, documentation, SRv6,
 * unique-local, link-local, site-local, multicast.
 */
const PRIVATE_V6: [string, number][] = [
  ['::', 128],
  ['::1', 128],
  ['100::', 64],
  ['2001:2::', 48],
  ['2001:10::', 28],
  ['2001:db8::', 32],
  ['3fff::', 20],
  ['5f00::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
];

const V4 = blockList(PRIVATE_V4, 'ipv4');
const V6 = blockList(PRIVATE_V6, 'ipv6');

type Hextets = number[];

/**
 * IPv6 forms that carry an IPv4 address. Each is judged by the IPv4 address it
 * reaches, so NAT64 to a public host passes and 6to4 to loopback does not. Teredo
 * obscures its address, and local-use NAT64 is only decoded in its /96 layout; other
 * layouts put the IPv4 address elsewhere, so both reach `null` and are refused outright.
 */
const EMBEDDED_V4: {
  matches: (h: Hextets) => boolean;
  reaches: (h: Hextets) => string | null;
}[] = [
  { matches: (h) => zeros(h, 0, 5) && h[5] === 0xffff, reaches: lastV4 },
  { matches: (h) => zeros(h, 0, 4) && h[4] === 0xffff && h[5] === 0, reaches: lastV4 },
  { matches: (h) => zeros(h, 0, 6), reaches: lastV4 },
  { matches: (h) => h[0] === 0x64 && h[1] === 0xff9b && zeros(h, 2, 6), reaches: lastV4 },
  {
    matches: (h) => h[0] === 0x64 && h[1] === 0xff9b && h[2] === 1,
    reaches: (h) => (zeros(h, 3, 6) ? lastV4(h) : null),
  },
  { matches: (h) => h[0] === 0x2002, reaches: (h) => v4From(h[1], h[2]) },
  { matches: (h) => h[0] === 0x2001 && h[1] === 0, reaches: () => null },
];

/** True for any address that is not on the public internet. Anything unparseable counts as private. */
export function isPrivateAddress(ip: string): boolean {
  const address = ip.replace(/%.*$/, '');
  const version = isIP(address);
  if (version === 4) return V4.check(address, 'ipv4');
  if (version !== 6) return true;
  if (V6.check(address, 'ipv6')) return true;
  const embedded = embeddedV4(expandIPv6(address));
  if (embedded === undefined) return false;
  return embedded === null || isPrivateAddress(embedded);
}

function embeddedV4(hextets: Hextets): string | null | undefined {
  return EMBEDDED_V4.find((form) => form.matches(hextets))?.reaches(hextets);
}

/** `2002:7f00:1::` becomes eight numbers; a trailing dotted IPv4 counts as two. */
function expandIPv6(address: string): Hextets {
  const [head = '', tail] = dottedTailToHex(address).split('::');
  const left = parts(head);
  const right = tail === undefined ? [] : parts(tail);
  const gap = new Array<number>(8 - left.length - right.length).fill(0);
  return [...left, ...gap, ...right];
}

/** `::ffff:127.0.0.1` becomes `::ffff:7f00:1`. */
function dottedTailToHex(address: string): string {
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(address)?.[1];
  if (tail === undefined) return address;
  const [a = 0, b = 0, c = 0, d = 0] = tail.split('.').map(Number);
  const hex = `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  return address.slice(0, -tail.length) + hex;
}

const parts = (group: string): Hextets =>
  group === '' ? [] : group.split(':').map((part) => parseInt(part, 16));

const zeros = (h: Hextets, from: number, to: number): boolean =>
  h.slice(from, to).every((part) => part === 0);

function lastV4(h: Hextets): string {
  return v4From(h[6], h[7]);
}

function v4From(high = 0, low = 0): string {
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
}

function blockList(ranges: [string, number][], family: 'ipv4' | 'ipv6'): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of ranges) list.addSubnet(network, prefix, family);
  return list;
}
