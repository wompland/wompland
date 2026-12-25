import { networkInterfaces } from 'node:os';

/** Whether an IPv4 address is of this machine, so that the caller runs here too. */
export function isOwnAddress(address: string | undefined): boolean {
  if (address === undefined || address.startsWith('127.')) return true;
  const own = Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []);
  return own.some((candidate) => candidate.address === address);
}
