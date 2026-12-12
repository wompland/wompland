import type { Context } from 'hono';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import type { ProviderId, SignInMethods } from '../core/account.ts';
import type { UserId } from '../core/ids.ts';
import { canRemoveSignIn, parseDisplayName, parseUsername, PROVIDER_IDS } from '../core/account.ts';
import type { Notice } from '../ui/account.ts';
import { accountPage } from '../ui/account.ts';
import type { AppDeps } from './app.ts';
import { appsFor } from './apps.ts';
import {
  parseEmail,
  sendEmailLink,
  signInFailed,
  stringField,
  startUpstreamSignIn,
} from './login.ts';
import type { Passkeys } from './passkeys.ts';
import { PasskeyError, passkeyResponseSchema } from './passkeys.ts';
import type { CurrentSession, Sessions } from './session.ts';

/** Messages that a redirect asks /account to show, by name, so a link cannot inject text. */
const NOTICES: Record<string, Notice> = {
  linked: { tone: 'success', text: 'Sign-in added. You can now use it to sign in to WompLand.' },
  'identity-removed': { tone: 'success', text: 'Sign-in removed.' },
  renamed: { tone: 'success', text: 'Name saved. Womps see it within 15 minutes.' },
  'bad-name': {
    tone: 'warning',
    text: 'Names need 1 to 80 characters, with no control characters. Your name is unchanged.',
  },
  'username-saved': { tone: 'success', text: 'Username saved. Womps see it within 15 minutes.' },
  'bad-username': {
    tone: 'warning',
    text: 'Usernames need 2 to 30 letters and digits, with single hyphens between them if you like. A few names are reserved. Your username is unchanged.',
  },
  'username-taken': {
    tone: 'warning',
    text: 'Someone else has that username. Your username is unchanged.',
  },
  'passkey-added': { tone: 'success', text: 'Passkey added. You can now sign in with it.' },
  'passkey-removed': { tone: 'success', text: 'Passkey removed.' },
  'email-sent': {
    tone: 'success',
    text: 'We sent a link to that address. Open it in this browser to add it.',
  },
  'email-failed': {
    tone: 'warning',
    text: 'We could not send the email. Please try again in a moment.',
  },
  'last-sign-in': {
    tone: 'warning',
    text: 'That is your only way to sign in, so it stays. Add another one first.',
  },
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
        identities: deps.store.accounts.listIdentities(user.id),
        passkeys: deps.store.accounts.listPasskeys(user.id),
        canRemove: canRemoveSignIn(signInMethods(deps, user.id)),
        providers: deps.providers.map(({ id, label }) => ({ id, label })),
        apps: appsFor(deps.store, user),
        emailEnabled: deps.mailer !== undefined,
        notice: NOTICES[c.req.query('notice') ?? ''],
      }),
    );
  });

  routes.post('/name', async (c) => {
    const name = parseDisplayName(stringField(await c.req.parseBody(), 'name') ?? '');
    if (name === undefined) return c.redirect('/account?notice=bad-name');
    deps.store.accounts.rename(c.var.session.user.id, name);
    return c.redirect('/account?notice=renamed');
  });

  routes.post('/username', async (c) => {
    const { user } = c.var.session;
    const username = parseUsername(stringField(await c.req.parseBody(), 'username') ?? '');
    if (username === undefined) return c.redirect('/account?notice=bad-username');
    const holder = deps.store.accounts.findByUsername(username);
    if (holder !== undefined && holder.id !== user.id) {
      return c.redirect('/account?notice=username-taken');
    }
    deps.store.accounts.setUsername(user.id, username);
    return c.redirect('/account?notice=username-saved');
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

  routes.post('/passkeys/:id/delete', (c) =>
    removeSignIn(c, deps, 'passkey-removed', (userId) =>
      deps.store.accounts.deletePasskey(userId, c.req.param('id')),
    ),
  );

  routes.post('/identities/delete', async (c) => {
    const body = await c.req.parseBody();
    const provider = parseProviderId(stringField(body, 'provider'));
    const subject = stringField(body, 'subject');
    if (provider === undefined || subject === undefined) return c.text('Bad request', 400);
    return removeSignIn(c, deps, 'identity-removed', (userId) =>
      deps.store.accounts.deleteIdentity(userId, provider, subject),
    );
  });

  routes.post('/link/email', async (c) => {
    if (deps.mailer === undefined) return c.notFound();
    const email = parseEmail(stringField(await c.req.parseBody(), 'email'));
    if (email === undefined) return signInFailed(c, 'Enter a valid email address.');
    const result = await sendEmailLink(c, deps, {
      email,
      returnTo: '/account?notice=linked',
      linkingUserId: c.var.session.user.id,
    });
    return c.redirect(`/account?notice=${result === 'failed' ? 'email-failed' : 'email-sent'}`);
  });

  routes.post('/link/:provider', (c) => {
    const provider = deps.providers.find(({ id }) => id === c.req.param('provider'));
    if (provider === undefined) return c.notFound();
    return startUpstreamSignIn(c, deps, {
      provider,
      returnTo: '/account?notice=linked',
      linkingUserId: c.var.session.user.id,
    });
  });

  return routes;
}

function signInMethods(deps: AppDeps, userId: UserId): SignInMethods {
  return {
    identities: deps.store.accounts.listIdentities(userId).length,
    passkeys: deps.store.accounts.listPasskeys(userId).length,
  };
}

/** Removes one way to sign in, unless it is the user's last. */
function removeSignIn(
  c: Context<AccountEnv>,
  deps: AppDeps,
  notice: string,
  remove: (userId: UserId) => void,
): Response {
  const userId = c.var.session.user.id;
  if (!canRemoveSignIn(signInMethods(deps, userId))) {
    return c.redirect('/account?notice=last-sign-in');
  }
  remove(userId);
  return c.redirect(`/account?notice=${notice}`);
}

function parseProviderId(value: string | undefined): ProviderId | undefined {
  return PROVIDER_IDS.find((id) => id === value);
}
