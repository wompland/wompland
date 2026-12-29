/** The part of an address that a person blocks, without `www`. */
export const domainOf = (address: string) => new URL(address).hostname.replace(/^www\./, '');

/** Whether an address is on one of the domains, or on a subdomain of one. */
export function isFrom(address: string, domains: string[]): boolean {
  const { hostname } = new URL(address);
  return domains.some((domain) => `.${hostname}`.endsWith(`.${domain}`));
}
