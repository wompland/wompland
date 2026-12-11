import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { accountPage } from '../ui/account.ts';
import type { AppDeps } from './app.ts';
import { upstreamSignInUrl } from './login.ts';
import type { CurrentSession, Sessions } from './session.ts';

/** Confirmations that a redirect asks /account to show, by name, so a link cannot inject text. */
const NOTICES: Record<string, string> = {
  linked: 'Sign-in added. You can now use it to sign in to WompLand.',
};

type AccountEnv = { Variables: { session: CurrentSession } };

/** Pages for the signed-in user. Everyone else is sent to sign in first. */
export function accountRoutes(deps: AppDeps, sessions: Sessions): Hono<AccountEnv> {
  const routes = new Hono<AccountEnv>();
  routes.use(csrf({ origin: new URL(deps.issuer).origin }));
  routes.use(async (c, next) => {
    const session = sessions.current(c);
    if (session === undefined) {
      const url = new URL(c.req.url);
      const returnTo = c.req.method === 'GET' ? url.pathname + url.search : '/account';
      return c.redirect(`/login?return_to=${encodeURIComponent(returnTo)}`);
    }
    c.set('session', session);
    await next();
  });

  routes.get('/', (c) => {
    const { user } = c.var.session;
    return c.html(
      accountPage({
        user,
        identities: deps.store.listIdentities(user.id),
        passkeys: deps.store.listPasskeys(user.id),
        providers: deps.providers.map(({ id, label }) => ({ id, label })),
        emailEnabled: false,
        notice: NOTICES[c.req.query('notice') ?? ''],
      }),
    );
  });

  routes.post('/link/:provider', (c) => {
    const provider = deps.providers.find(({ id }) => id === c.req.param('provider'));
    if (provider === undefined) return c.notFound();
    return c.redirect(
      upstreamSignInUrl(deps, provider, {
        returnTo: '/account?notice=linked',
        linkingUserId: c.var.session.user.id,
      }),
    );
  });

  return routes;
}
