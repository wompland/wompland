import type { Context } from 'hono';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import type { ProviderId, SignInMethods } from '../core/account.ts';
import { mcpServerAt } from '../core/agent.ts';
import type { UserId } from '../core/ids.ts';
import { canRemoveSignIn, PROVIDER_IDS } from '../core/account.ts';
import { checkName, emailOf, PROFILE_PROBLEMS, verifiedEmailsOf } from '../core/profile.ts';
import { accountPage } from '../ui/account.ts';
import { appTiles } from '../ui/app-tiles.ts';
import type { ConnectedAgent } from '../ui/agents.ts';
import type { ConnectedApp } from '../ui/connections.ts';
import { usernamePage } from '../ui/username.ts';
import type { AppDeps } from './app.ts';
import { appsFor, menuFor } from './apps.ts';
import { signInFailed } from './complete-sign-in.ts';
import { sendEmailLink } from './email-login.ts';
import { parseEmail, stringField } from './form.ts';
import type { NoticeName } from './notices.ts';
import { accountWith, findNotice } from './notices.ts';
import type { Passkeys } from './passkeys.ts';
import { PasskeyError, passkeyResponseSchema } from './passkeys.ts';
import { savePrimaryEmail, saveUsername, suggestedUsername, usernameCheck } from './profile.ts';
import { startUpstreamSignIn } from './provider-login.ts';
import type { CurrentSession, Sessions } from './session.ts';
import type { Store } from './store/store.ts';
import { welcomeRoutes } from './welcome.ts';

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
    const identities = deps.store.accounts.listIdentities(user.id);
    return c.html(
      accountPage({
        user,
        identities,
        emails: verifiedEmailsOf(identities),
        email: emailOf(user, identities),
        passkeys: deps.store.accounts.listPasskeys(user.id),
        canRemove: canRemoveSignIn(signInMethods(deps, user.id)),
        providers: deps.providers.map(({ id, label }) => ({ id, label })),
        apps: appsFor(deps.store, user),
        connectedApps: connectedApps(deps.store, user.id),
        connectedAgents: agentsOf(deps.store, user.id),
        emailEnabled: deps.mailer !== undefined,
        notice: findNotice(c.req.query('notice')),
      }),
    );
  });

  /** The items of the app menu in the header, for app-menu.ts. */
  routes.get('/apps', (c) => {
    const { user } = c.var.session;
    c.header('Cache-Control', 'no-store');
    return c.html(appTiles(menuFor(deps, user, user.picture)));
  });

  routes.post('/name', async (c) => {
    const name = checkName(stringField(await c.req.parseBody(), 'name') ?? '');
    if (!name.ok) return c.redirect(accountWith(name.problem));
    deps.store.accounts.rename(c.var.session.user.id, name.value);
    return c.redirect(accountWith('renamed'));
  });

  routes.get('/username', (c) => {
    const { user } = c.var.session;
    const value = user.username ?? suggestedUsername(deps.store, user) ?? '';
    return c.html(usernamePage({ user, value }));
  });

  routes.post('/username', async (c) => {
    const { user } = c.var.session;
    const raw = stringField(await c.req.parseBody(), 'username') ?? '';
    const username = saveUsername(deps.store, user, raw);
    if (!username.ok) {
      return c.html(
        usernamePage({ user, value: raw, error: PROFILE_PROBLEMS[username.problem] }),
        400,
      );
    }
    return c.redirect(accountWith('username-saved'));
  });

  routes.post('/primary-email', async (c) => {
    const { user } = c.var.session;
    const raw = stringField(await c.req.parseBody(), 'email') ?? '';
    const email = savePrimaryEmail(deps.store, user, raw);
    if (!email.ok) return c.text(PROFILE_PROBLEMS[email.problem], 400);
    return c.redirect(accountWith('primary-email-saved'));
  });

  /** Whether the person could take a username, for forms that check as they are filled in. */
  routes.get('/username-check', (c) => {
    const username = usernameCheck(deps.store, c.var.session.user, c.req.query('username') ?? '');
    c.header('Cache-Control', 'no-store');
    return c.json(
      username.ok ? { ok: true } : { ok: false, message: PROFILE_PROBLEMS[username.problem] },
    );
  });

  routes.route('/welcome', welcomeRoutes(deps));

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
    return c.json({ redirect: accountWith('passkey-added') });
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

  routes.post('/connections/:clientId/disconnect', (c) => {
    deps.store.connections.disconnect(c.var.session.user.id, c.req.param('clientId'));
    return c.redirect(accountWith('disconnected'));
  });

  routes.post('/agents/:id/disconnect', (c) => {
    deps.store.agentGrants.end(c.var.session.user.id, c.req.param('id'));
    return c.redirect(accountWith('agent-disconnected'));
  });

  routes.post('/link/email', async (c) => {
    if (deps.mailer === undefined) return c.notFound();
    const email = parseEmail(stringField(await c.req.parseBody(), 'email'));
    if (email === undefined) return signInFailed(c, 'Enter a valid email address.');
    const result = await sendEmailLink(c, deps, {
      email,
      returnTo: accountWith('linked'),
      linkingUserId: c.var.session.user.id,
    });
    return c.redirect(accountWith(result === 'failed' ? 'email-failed' : 'email-sent'));
  });

  routes.post('/link/:provider', (c) => {
    const provider = deps.providers.find(({ id }) => id === c.req.param('provider'));
    if (provider === undefined) return c.notFound();
    return startUpstreamSignIn(c, deps, {
      provider,
      returnTo: accountWith('linked'),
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
  notice: NoticeName,
  remove: (userId: UserId) => void,
): Response {
  const userId = c.var.session.user.id;
  if (!canRemoveSignIn(signInMethods(deps, userId))) {
    return c.redirect(accountWith('last-sign-in'));
  }
  remove(userId);
  return c.redirect(accountWith(notice));
}

function parseProviderId(value: string | undefined): ProviderId | undefined {
  return PROVIDER_IDS.find((id) => id === value);
}

/** The apps that the person agreed to connect. Nobody was asked about those that are part of WompLand. */
function connectedApps(store: Store, userId: UserId): ConnectedApp[] {
  return store.connections
    .listFor(userId)
    .map((connection) => ({ connection, client: store.clients.get(connection.clientId) }))
    .filter(({ client }) => !client.isPartOfWompLand);
}

function agentsOf(store: Store, userId: UserId): ConnectedAgent[] {
  const clients = store.clients.list();
  return store.agentGrants.listFor(userId).map((grant) => ({
    grant,
    agent: store.clients.get(grant.clientId),
    womp: mcpServerAt(grant.resource, clients)?.womp,
  }));
}
