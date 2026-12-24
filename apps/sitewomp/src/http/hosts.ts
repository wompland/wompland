import type { LiveSites } from '../live-sites.ts';
import { serveSite } from './serve-site.ts';

type Fetch = (request: Request) => Response | Promise<Response>;

export interface HostsOptions {
  appUrl: string;
  admin: Fetch;
  live: LiveSites;
}

/** Answers for every host name on one port: the admin's, each site's, and this machine's own. */
export function byHost({ appUrl, admin, live }: HostsOptions): Fetch {
  const adminHost = new URL(appUrl).host;
  return (request) => {
    const url = new URL(request.url);
    if (url.host === adminHost) return admin(request);
    if (url.hostname === '127.0.0.1') return answerServer(url, live);
    const files = live.at(url.host);
    return files === undefined ? notFound() : serveSite(request, files);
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

const notFound = () => new Response('Not found.\n', { status: 404 });
