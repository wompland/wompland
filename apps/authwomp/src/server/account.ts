import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { accountPage } from '../ui/account.ts';
import type { AppDeps } from './app.ts';
import {
  parseEmail,
  sendEmailLink,
  signInFailed,
  stringField,
  upstreamSignInUrl,
} from './login.ts';
import type { Passkeys } from './passkeys.ts';
import { PasskeyError, passkeyResponseSchema } from './passkeys.ts';
import type { CurrentSession, Sessions } from './session.ts';

/** Confirmations that a redirect asks /account to show, by name, so a link cannot inject text. */
const NOTICES: Record<string, string> = {
  linked: 'Sign-in added. You can now use it to sign in to WompLand.',
  'passkey-added': 'Passkey added. You can now sign in with it.',
  'passkey-removed': 'Passkey removed.',
  'email-sent': 'We sent a link to that address. Open it in this browser to add it.',
};

type AccountEnv = { Variables: { session: CurrentSession } };

/** Pages for the signed-in user. Everyone else is sent to sign in first. */
export function accountRoutes(
  deps: AppDeps,
  sessions: Sessions,
  passkeys: Passkeys,
): Hono<AccountEnv> {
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
        emailEnabled: deps.mailer !== undefined,
        notice: NOTICES[c.req.query('notice') ?? ''],
      }),
    );
  });

  routes.post('/passkeys/options', async (c) =>
    c.json(await passkeys.registrationOptions(c.var.session.user)),
  );

  routes.post('/passkeys/verify', async (c) => {
    const posted = passkeyResponseSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!posted.success) return c.json({ error: 'The passkey response is malformed.' }, 400);
    try {
      await passkeys.register(c.var.session.user, posted.data);
    } catch (error) {
      if (!(error instanceof PasskeyError)) throw error;
      return c.json({ error: error.message }, 400);
    }
    return c.json({ redirect: '/account?notice=passkey-added' });
  });

  routes.post('/passkeys/:id/delete', (c) => {
    deps.store.deletePasskey(c.var.session.user.id, c.req.param('id'));
    return c.redirect('/account?notice=passkey-removed');
  });

  routes.post('/link/email', async (c) => {
    if (deps.mailer === undefined) return c.notFound();
    const email = parseEmail(stringField(await c.req.parseBody(), 'email'));
    if (email === undefined) return signInFailed(c, 'Enter a valid email address.');
    const result = await sendEmailLink(deps, email, {
      returnTo: '/account?notice=linked',
      linkingUserId: c.var.session.user.id,
    });
    if (result === 'failed') {
      return signInFailed(c, 'We could not send the email. Please try again in a moment.', 502);
    }
    return c.redirect('/account?notice=email-sent');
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
