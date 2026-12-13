import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { safeReturnTo } from '../core/return-to.ts';
import { loginPage } from '../ui/login.ts';
import type { AppDeps } from './app.ts';
import { emailLoginRoutes } from './email-login.ts';
import type { Passkeys } from './passkeys.ts';
import { PasskeyError, passkeyResponseSchema } from './passkeys.ts';
import { providerLoginRoutes } from './provider-login.ts';
import type { Sessions } from './session.ts';

/** The sign-in page and every way to sign in. */
export function loginRoutes(deps: AppDeps, sessions: Sessions, passkeys: Passkeys): Hono {
  const routes = new Hono();
  routes.use(csrf({ origin: new URL(deps.issuer).origin }));

  routes.get('/login', (c) => {
    const returnTo = safeReturnTo(c.req.query('return_to'));
    if (sessions.current(c) !== undefined) return c.redirect(returnTo);
    return c.html(
      loginPage({
        providers: deps.providers.map(({ id, label }) => ({ id, label })),
        emailEnabled: deps.mailer !== undefined,
        returnTo,
      }),
    );
  });

  routes.post('/logout', (c) => {
    sessions.end(c);
    return c.redirect('/login');
  });

  routes.post('/login/passkey/options', async (c) => c.json(await passkeys.signInOptions()));

  routes.post('/login/passkey/verify', async (c) => {
    const posted = passkeyResponseSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!posted.success) return c.json({ error: 'The passkey response is malformed.' }, 400);
    try {
      sessions.start(c, await passkeys.signIn(posted.data));
    } catch (error) {
      if (!(error instanceof PasskeyError)) throw error;
      deps.metrics.signIn('passkey', 'failed');
      return c.json({ error: error.message }, 400);
    }
    deps.metrics.signIn('passkey', 'signIn');
    return c.json({ redirect: safeReturnTo(posted.data.returnTo) });
  });

  routes.route('/', emailLoginRoutes(deps, sessions));
  // Last, because /login/:provider would also match the paths above.
  routes.route('/', providerLoginRoutes(deps, sessions));
  return routes;
}
