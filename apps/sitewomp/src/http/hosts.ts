import type { LiveSites } from '../live-sites.ts';
import { serveSite } from './serve-site.ts';
import { isWebmention, type TakeWebmention } from './webmention-endpoint.ts';

type Fetch = (request: Request) => Response | Promise<Response>;

export interface HostsOptions {
  appUrl: string;
  admin: Fetch;
  live: LiveSites;
  takeWebmention: TakeWebmention;
}

/** Answers for every host name on one port: the admin's, each site's, and this machine's own. */
export function byHost({ appUrl, admin, live, takeWebmention }: HostsOptions): Fetch {
  const adminHost = new URL(appUrl).host;
  return (request) => {
    const url = new URL(request.url);
    if (url.host === adminHost) return admin(request);
    if (url.hostname === '127.0.0.1') return answerServer(url, live);
    const site = live.at(url.host);
    if (site === undefined) return notFound();
    // Also at an earlier main address, which pages elsewhere can still name.
    if (isWebmention(request, url)) return takeWebmention(request, site.name);
    return site.movedTo === undefined ? serveSite(request, site.files) : lead(url, site.movedTo);
  };
}

/** What Caddy and the deploy script ask at 127.0.0.1. */
function answerServer({ pathname, searchParams }: URL, live: LiveSites): Response {
  if (pathname === '/healthz') return new Response('ok');
  // Caddy gets a certificate only for a domain that this answers with 200.
  if (pathname === '/domain-check' && live.at(searchParams.get('domain') ?? '') !== undefined) {
    return new Response('ok');
  }
  return notFound();
}

/** Not for ever, because browsers would remember it after the main address of the site changed. */
function lead({ pathname, search }: URL, address: string): Response {
  const location = new URL(address).origin + pathname + search;
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-cache' } });
}

const notFound = () => new Response('Not found.\n', { status: 404 });
