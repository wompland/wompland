declare const domain: unique symbol;
/** A domain of someone's own, such as `www.bonnieshell.com`, in the form that browsers send. */
export type Domain = string & { [domain]: true };

const NAME = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])$/;
const MAX_LENGTH = 253;

/** Reads a domain, also from the address of a page. */
export function parseDomain(text: string): Domain | undefined {
  const typed = text.trim();
  const url = URL.parse(typed.includes('://') ? typed : `https://${typed}`);
  if (url === null || url.hostname.length > MAX_LENGTH || !NAME.test(url.hostname)) {
    return undefined;
  }
  return url.hostname as Domain;
}

/** Whether `domain` is `parent` or a subdomain of it. */
export const isWithin = (domain: Domain, parent: string) => `.${domain}`.endsWith(`.${parent}`);
