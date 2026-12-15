import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import type { UserId } from '../core/ids.ts';
import { safeReturnTo } from '../core/return-to.ts';
import { loginPage } from '../ui/login.ts';
import type { AppDeps } from './app.ts';
import { AccountBlockedError } from './errors.ts';
import { emailLoginRoutes } from './email-login.ts';
import type { Passkeys } from './passkeys.ts';
import { PasskeyError, passkeyResponseSchema } from './passkeys.ts';
import { providerLoginRoutes } from './provider-login.ts';
import type { Sessions } from './session.ts';
import { continueAfterSignIn } from './account-steps.ts';

/** The sign-in page and every way to sign in. */
export function loginRoutes(deps: AppDeps, sessions: Sessions, passkeys: Passkeys): Hono {
  const routes = new Hono();
  routes.use(csrf({ origin: new URL(deps.issuer).origin }));

  routes.get('/login', (c) => {
    const returnTo = safeReturnTo(c.req.query('return_to'));
    const session = sessions.current(c);
    if (session !== undefined) return c.redirect(continueAfterSignIn(deps, session.user, returnTo));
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
    let userId: UserId;
    try {
      userId = await passkeys.signIn(posted.data);
      sessions.start(c, userId);
    } catch (error) {
      if (!(error instanceof PasskeyError || error instanceof AccountBlockedError)) throw error;
      deps.metrics.signIn('passkey', 'failed');
      return c.json({ error: error.message }, error instanceof AccountBlockedError ? 403 : 400);
    }
    deps.metrics.signIn('passkey', 'signIn');
    const returnTo = safeReturnTo(posted.data.returnTo);
    return c.json({
      redirect: continueAfterSignIn(deps, deps.store.accounts.get(userId), returnTo),
    });
  });

  routes.route('/', emailLoginRoutes(deps, sessions));
  // Last, because /login/:provider would also match the paths above.
  routes.route('/', providerLoginRoutes(deps, sessions));
  return routes;
}
