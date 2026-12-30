import type { OidcEnv } from '@wompland/oidc-client';
import type { Context } from 'hono';

import { personId, type PersonId } from '../person.ts';
import type { Html } from '../ui/layout.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';

export type PersonContext = Context<OidcEnv>;
export type PageStatus = 200 | 400 | 404 | 409 | 503;

export const personOf = (c: PersonContext): PersonId => personId(c.var.user.sub);

export function pageSender(issuer: string) {
  return (c: Context, body: Html, status: PageStatus = 200) => {
    setPageHeaders(c, pageCsp(issuer));
    return c.html(body, status);
  };
}
