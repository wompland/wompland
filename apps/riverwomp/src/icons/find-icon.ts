import { readLimited, ResponseTooLarge, type OutboundFetch } from '@wompland/outbound';

import { iconImage, type IconImage } from './image.ts';
import type { Site } from './site.ts';

/** What looking for a site's icon came to. `failed` says nothing about the site: ask again. */
export type IconAnswer =
  { kind: 'image'; image: IconImage } | { kind: 'none' } | { kind: 'failed' };

export interface IconFetch {
  /** Refuses private addresses unless the operator allowed them. */
  outbound: OutboundFetch;
  userAgent: string;
  /** Ends the search early. */
  stop: AbortSignal;
}

/** Many a real one holds several sizes and passes 64 KB. Few pass this. */
const MAX_ICON_BYTES = 200 * 1024;
const TIMEOUT_MS = 10_000;
/** Knows the icons that sites declare in their pages, not only at `/favicon.ico`. */
const ICON_SERVICE = 'https://icons.duckduckgo.com/ip3/';
/** A name on the public web, not an IP address or a bare name such as `localhost`. */
const PUBLIC_NAME = /\.[a-z][a-z0-9-]*$/i;

/** Where to look for an icon. */
export interface IconSearch {
  site: Site;
  /** Whether the icon service may learn that someone here reads this site. */
  mayAskService: boolean;
}

/**
 * Asks the site first, so the icon service learns only of sites that keep no icon at
 * the usual place, and only when a public list has them. Of the 457 sites in the lists
 * under `test/fixtures`, each had an icon for 273, and together they had one for 345.
 */
export async function findIcon(
  { site, mayAskService }: IconSearch,
  icons: IconFetch,
): Promise<IconAnswer> {
  const own = await askFor(`${site}/favicon.ico`, icons);
  const { hostname } = new URL(site);
  if (own.kind === 'image' || !mayAskService || !PUBLIC_NAME.test(hostname)) return own;
  const known = await askFor(`${ICON_SERVICE}${hostname}.ico`, icons);
  // A site in trouble may still have the icon it had, so the service alone cannot say it has none.
  return known.kind === 'none' ? own : known;
}

async function askFor(url: string, { outbound, userAgent, stop }: IconFetch): Promise<IconAnswer> {
  try {
    const response = await outbound(url, {
      headers: { accept: 'image/*', 'user-agent': userAgent },
      signal: AbortSignal.any([stop, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { kind: isPassing(response.status) ? 'failed' : 'none' };
    }
    const image = iconImage(await readLimited(response, MAX_ICON_BYTES));
    return image ? { kind: 'image', image } : { kind: 'none' };
  } catch (err) {
    return { kind: err instanceof ResponseTooLarge ? 'none' : 'failed' };
  }
}

const isPassing = (status: number) => status >= 500 || status === 429;
