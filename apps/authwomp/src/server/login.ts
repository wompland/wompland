import type { Context } from 'hono';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { z } from 'zod';
import type { UpstreamProfile } from '../core/account.ts';
import { resolveAccount } from '../core/account.ts';
import type { UserId } from '../core/ids.ts';
import { safeReturnTo } from '../core/return-to.ts';
import { messagePage } from '../ui/layout.ts';
import { loginPage } from '../ui/login.ts';
import type { AppDeps } from './app.ts';
import type { OAuthProvider } from './providers/provider.ts';
import { UpstreamError } from './providers/provider.ts';
import type { Sessions } from './session.ts';

/** Where a sign-in goes once the person has proved who they are. */
export interface SignInTarget {
  returnTo: string;
  /** Set when a signed-in user is adding this sign-in to their account. */
  linkingUserId?: UserId | undefined;
}

const signInTargetSchema = z.object({
  returnTo: z.string(),
  linkingUserId: z
    .string()
    .optional()
    .transform((id) => id as UserId | undefined),
});
const oauthTicketSchema = signInTargetSchema.extend({ provider: z.string() });

export function loginRoutes(deps: AppDeps, sessions: Sessions): Hono {
  const routes = new Hono();
  routes.use(csrf({ origin: new URL(deps.issuer).origin }));

  routes.get('/login', (c) => {
    const returnTo = safeReturnTo(c.req.query('return_to'));
    if (sessions.current(c) !== undefined) return c.redirect(returnTo);
    return c.html(
      loginPage({
        providers: deps.providers.map(({ id, label }) => ({ id, label })),
        emailEnabled: false,
        returnTo,
      }),
    );
  });

  routes.post('/logout', (c) => {
    sessions.end(c);
    return c.redirect('/login');
  });

  routes.post('/login/:provider', async (c) => {
    const provider = findProvider(deps, c.req.param('provider'));
    if (provider === undefined) return c.notFound();
    const form = await c.req.parseBody();
    const returnTo = safeReturnTo(
      typeof form['return_to'] === 'string' ? form['return_to'] : undefined,
    );
    return c.redirect(upstreamSignInUrl(deps, provider, { returnTo }));
  });

  routes.get('/login/:provider/callback', async (c) => {
    const provider = findProvider(deps, c.req.param('provider'));
    if (provider === undefined) return c.notFound();
    const ticket = oauthTicketSchema.safeParse(
      deps.store.takeTicket('oauth', c.req.query('state') ?? ''),
    );
    if (!ticket.success || ticket.data.provider !== provider.id) {
      return signInFailed(c, 'This sign-in has expired or was already used. Please start again.');
    }
    const code = c.req.query('code');
    if (code === undefined) return signInFailed(c, `${provider.label} did not sign you in.`);
    let profile: UpstreamProfile;
    try {
      profile = await provider.fetchProfile(code, callbackUrl(deps, provider));
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error;
      console.error(error);
      return signInFailed(
        c,
        `${provider.label} could not confirm who you are. Please try again.`,
        502,
      );
    }
    return completeSignIn(c, { deps, sessions }, profile, ticket.data);
  });

  return routes;
}

function findProvider(deps: AppDeps, id: string): OAuthProvider | undefined {
  return deps.providers.find((provider) => provider.id === id);
}

function callbackUrl(deps: AppDeps, provider: OAuthProvider): string {
  return `${deps.issuer}/login/${provider.id}/callback`;
}

/** The sign-in service URL to send the browser to, with a one-time state ticket. */
export function upstreamSignInUrl(
  deps: AppDeps,
  provider: OAuthProvider,
  target: SignInTarget,
): string {
  const state = deps.store.createTicket('oauth', { ...target, provider: provider.id });
  return provider.authorizationUrl(state, callbackUrl(deps, provider));
}

export function parseSignInTarget(data: unknown): SignInTarget | undefined {
  const parsed = signInTargetSchema.safeParse(data);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Applies resolveAccount to a confirmed upstream profile: signs the browser
 * in, or attaches the sign-in to the account that is linking it.
 */
export function completeSignIn(
  c: Context,
  { deps, sessions }: { deps: AppDeps; sessions: Sessions },
  profile: UpstreamProfile,
  target: SignInTarget,
): Response | Promise<Response> {
  const { store } = deps;
  const { linkingUserId } = target;
  const current = sessions.current(c);
  if (linkingUserId !== undefined && current?.user.id !== linkingUserId) {
    return signInFailed(
      c,
      'Open the link in the browser where you are signed in to add this sign-in to your account.',
      403,
    );
  }
  const decision = resolveAccount({
    profile,
    identityOwner: store.findIdentityOwner(profile.provider, profile.subject),
    linkingUser: linkingUserId,
    verifiedEmailOwners: store.findVerifiedEmailOwners(profile.verifiedEmails),
    userCount: store.countUsers(),
  });
  let userId: UserId;
  switch (decision.kind) {
    case 'conflict':
      return c.html(
        messagePage({
          title: 'Already linked',
          user: current?.user,
          message:
            'That sign-in belongs to another WompLand account. Sign in with it to use that account instead.',
          next: { href: '/account', label: 'Back to your account' },
        }),
        409,
      );
    case 'signIn':
    case 'link':
      userId = decision.userId;
      break;
    case 'create':
      userId = store.createUser({
        name: displayName(profile),
        picture: profile.picture,
        isAdmin: decision.isAdmin,
      }).id;
      break;
  }
  store.recordIdentity(userId, profile);
  if (linkingUserId === undefined) sessions.start(c, userId);
  return c.redirect(target.returnTo);
}

function displayName(profile: UpstreamProfile): string {
  return profile.name ?? profile.username ?? profile.verifiedEmails[0]?.split('@')[0] ?? 'Womper';
}

export function signInFailed(c: Context, message: string, status: 400 | 403 | 502 = 400) {
  return c.html(
    messagePage({ title: 'Sign-in failed', message, next: { href: '/login', label: 'Try again' } }),
    status,
  );
}
