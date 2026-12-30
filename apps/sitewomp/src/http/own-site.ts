import type { OidcEnv } from '@wompland/oidc-client';
import type { Context } from 'hono';

import type { Sites } from '../db/sites.ts';
import { personIdOf, type Site } from '../site.ts';
import { hostingPath } from '../ui/admin.ts';
import type { Html } from '../ui/layout.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';

export type PersonContext = Context<OidcEnv>;
type SiteHandler = (c: PersonContext, site: Site) => Response | Promise<Response>;

/** Gives a handler the site that the address names. Someone else's site is not there. */
export function siteFinder(sites: Sites) {
  return (handle: SiteHandler) => (c: PersonContext) => {
    const site = sites.ownedBy(personIdOf(c.var.user.sub), c.req.param('name') ?? '');
    return site === undefined ? c.notFound() : handle(c, site);
  };
}

export function pageSender(issuer: string) {
  return (c: Context, body: Html, status: 200 | 400 | 404 | 409 = 200, nonce?: string) => {
    setPageHeaders(c, pageCsp(issuer, nonce));
    return c.html(body, status);
  };
}

export const backToHosting = (c: Context, { name }: Site) => c.redirect(hostingPath(name), 303);
