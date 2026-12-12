import { log } from '@wompland/telemetry';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { z } from 'zod';
import type { AccountDecision, UpstreamProfile, User } from '../core/account.ts';
import { parseDisplayName, resolveAccount } from '../core/account.ts';
import type { UserId } from '../core/ids.ts';
import { randomToken } from '../core/ids.ts';
import { pkceChallenge } from '../core/pkce.ts';
import { safeReturnTo } from '../core/return-to.ts';
import { signInLinkEmail } from '../ui/email.ts';
import { messagePage } from '../ui/layout.ts';
import { emailConfirmPage, loginPage } from '../ui/login.ts';
import type { AppDeps } from './app.ts';
import { BrowserBinding } from './browser-binding.ts';
import { MailError } from './mail/mailer.ts';
import type { Passkeys } from './passkeys.ts';
import { PasskeyError, passkeyResponseSchema } from './passkeys.ts';
import type { OAuthProvider } from './providers/provider.ts';
import { UpstreamError } from './providers/provider.ts';
import type { Sessions } from './session.ts';
import type { Store } from './store/store.ts';
import { EMAIL_SEND_MEMORY_MS } from './store/email-sends.ts';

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
const oauthTicketSchema = signInTargetSchema.extend({
  provider: z.string(),
  /** The hash of the browser binding cookie. */
  browser: z.string(),
  codeVerifier: z.string(),
});
const emailTicketSchema = signInTargetSchema.extend({
  email: z.string(),
  /** The hash of the browser binding cookie of the browser that asked for the link. */
  browser: z.string(),
});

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

  routes.post('/login/email', async (c) => {
    const form = await c.req.parseBody();
    const returnTo = safeReturnTo(stringField(form, 'return_to'));
    const email = parseEmail(stringField(form, 'email'));
    if (email === undefined) return signInFailed(c, 'Enter a valid email address.');
    return emailLinkSent(c, await sendEmailLink(c, deps, { email, returnTo }));
  });

  // Email links must work on another device, so the binding only changes what the page says.
  routes.get('/login/email/verify', (c) => {
    const token = c.req.query('token') ?? '';
    const ticket = emailTicketSchema.safeParse(deps.store.tickets.find('email', token));
    if (!ticket.success) return emailLinkExpired(c);
    return c.html(
      emailConfirmPage({
        token,
        email: ticket.data.email,
        linking: ticket.data.linkingUserId !== undefined,
        fromThisBrowser: new BrowserBinding(deps.issuer).holds(c, 'email', ticket.data.browser),
      }),
    );
  });

  routes.post('/login/email/verify', async (c) => {
    const form = await c.req.parseBody();
    const ticket = emailTicketSchema.safeParse(
      deps.store.tickets.take('email', stringField(form, 'token') ?? ''),
    );
    if (!ticket.success) return emailLinkExpired(c);
    new BrowserBinding(deps.issuer).release(c, 'email');
    const { email, ...target } = ticket.data;
    const profile: UpstreamProfile = { provider: 'email', subject: email, verifiedEmails: [email] };
    return completeSignIn(c, { deps, sessions }, profile, target);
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

  routes.post('/login/:provider', async (c) => {
    const provider = findProvider(deps, c.req.param('provider'));
    if (provider === undefined) return c.notFound();
    const form = await c.req.parseBody();
    const returnTo = safeReturnTo(stringField(form, 'return_to'));
    return startUpstreamSignIn(c, deps, { provider, returnTo });
  });

  routes.get('/login/:provider/callback', async (c) => {
    const provider = findProvider(deps, c.req.param('provider'));
    if (provider === undefined) return c.notFound();
    const ticket = oauthTicketSchema.safeParse(
      deps.store.tickets.take('oauth', c.req.query('state') ?? ''),
    );
    const binding = new BrowserBinding(deps.issuer);
    const startedHere = ticket.success && binding.holds(c, 'oauth', ticket.data.browser);
    // Only this sign-in's own callback clears the cookie, so a forged one cannot cancel it.
    if (startedHere) binding.release(c, 'oauth');
    if (!ticket.success || ticket.data.provider !== provider.id) {
      return signInFailed(c, 'This sign-in has expired or was already used. Please start again.');
    }
    if (!startedHere) {
      return signInFailed(
        c,
        'This sign-in was started in another browser. Please start again in this one.',
        403,
      );
    }
    const code = c.req.query('code');
    if (code === undefined) return signInFailed(c, `${provider.label} did not sign you in.`);
    let profile: UpstreamProfile;
    try {
      profile = await provider.fetchProfile(
        code,
        callbackUrl(deps, provider),
        ticket.data.codeVerifier,
      );
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error;
      log.error(`Sign-in with ${provider.label} failed`, error);
      deps.metrics.signIn(provider.id, 'failed');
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

/** A sign-in with an upstream service, on its way to `target`. */
export interface UpstreamSignIn extends SignInTarget {
  provider: OAuthProvider;
}

/**
 * Sends the browser to the sign-in service with a one-time state ticket, bound
 * to this browser and holding the PKCE verifier for the code that comes back.
 */
export function startUpstreamSignIn(
  c: Context,
  deps: AppDeps,
  { provider, ...target }: UpstreamSignIn,
): Response {
  const codeVerifier = randomToken();
  const state = deps.store.tickets.create('oauth', {
    ...target,
    provider: provider.id,
    browser: new BrowserBinding(deps.issuer).bind(c, 'oauth'),
    codeVerifier,
  });
  return c.redirect(
    provider.authorizationUrl(state, callbackUrl(deps, provider), pkceChallenge(codeVerifier)),
  );
}

/** A sign-in by email link, on its way to `target`. */
export interface EmailSignIn extends SignInTarget {
  email: string;
}

const MINUTE = 60_000;

/** Limits on email links, so AuthWomp cannot be used to flood an inbox or burn the mail quota. */
const EMAIL_SEND_LIMITS: { per: 'email' | 'ip'; max: number; withinMs: number }[] = [
  { per: 'email', max: 1, withinMs: MINUTE },
  { per: 'email', max: 5, withinMs: EMAIL_SEND_MEMORY_MS },
  { per: 'ip', max: 20, withinMs: EMAIL_SEND_MEMORY_MS },
];

/**
 * Emails a one-time link that proves the person controls `email`, then
 * continues to the target. The link is bound to this browser. Past a limit
 * nothing is sent; callers answer as if it was, so the page does not reveal
 * which addresses are being sent to.
 */
export async function sendEmailLink(
  c: Context,
  deps: AppDeps,
  { email, ...target }: EmailSignIn,
): Promise<'sent' | 'limited' | 'failed'> {
  if (deps.mailer === undefined) throw new Error('Email links are not configured');
  const ip = deps.clientIp(c);
  const limit = EMAIL_SEND_LIMITS.find(
    ({ per, max, withinMs }) =>
      deps.store.emailSends.count(per === 'email' ? { email } : { ip }, withinMs) >= max,
  );
  if (limit !== undefined) {
    log.warn(
      `Email link not sent: over ${limit.max} per ${limit.per} in ${limit.withinMs / MINUTE} min`,
    );
    deps.metrics.emailLink('limited');
    return 'limited';
  }
  const sendId = deps.store.emailSends.record({ email, ip });
  const token = deps.store.tickets.create('email', {
    ...target,
    email,
    browser: new BrowserBinding(deps.issuer).bind(c, 'email'),
  });
  const link = `${deps.issuer}/login/email/verify?token=${encodeURIComponent(token)}`;
  const purpose = target.linkingUserId === undefined ? 'sign-in' : 'link';
  try {
    await deps.mailer.send(await signInLinkEmail(email, link, purpose));
    deps.metrics.emailLink('sent');
    return 'sent';
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    log.error('Email link not sent', error);
    deps.store.emailSends.forget(sendId);
    deps.store.tickets.take('email', token);
    deps.metrics.emailLink('failed');
    return 'failed';
  }
}

function emailLinkExpired(c: Context) {
  return signInFailed(c, 'This link has expired or was already used. Please ask for a new one.');
}

function emailLinkSent(c: Context, result: 'sent' | 'limited' | 'failed') {
  if (result === 'failed') {
    return signInFailed(c, 'We could not send the email. Please try again in a moment.', 502);
  }
  return c.html(
    messagePage({
      title: 'Check your email',
      message: 'We sent you a sign-in link. It works once and expires in 15 minutes.',
    }),
  );
}

export function parseEmail(value: string | undefined): string | undefined {
  const parsed = z.email().safeParse(value?.trim());
  return parsed.success ? parsed.data.toLowerCase() : undefined;
}

export function stringField(form: Record<string, unknown>, name: string): string | undefined {
  const value = form[name];
  return typeof value === 'string' ? value : undefined;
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
    identityOwner: store.accounts.findIdentityOwner(profile.provider, profile.subject),
    linkingUser: linkingUserId,
    verifiedEmailOwners: store.accounts.findVerifiedEmailOwners(profile.verifiedEmails),
    userCount: store.accounts.count(),
  });
  deps.metrics.signIn(profile.provider, decision.kind);
  if (decision.kind === 'conflict') return alreadyLinked(c, current?.user);
  const userId = recordSignIn(store, profile, decision);
  if (linkingUserId === undefined) sessions.start(c, userId);
  return c.redirect(target.returnTo);
}

/** Records the sign-in on the account it belongs to, which may be new, and returns that account. */
function recordSignIn(
  store: Store,
  profile: UpstreamProfile,
  decision: Exclude<AccountDecision, { kind: 'conflict' }>,
): UserId {
  if (decision.kind === 'create') {
    const { isAdmin } = decision;
    return store.accounts.signUp(
      { name: displayName(profile), picture: profile.picture, isAdmin },
      profile,
    ).id;
  }
  store.accounts.recordIdentity(decision.userId, profile);
  return decision.userId;
}

function alreadyLinked(c: Context, user: User | undefined) {
  return c.html(
    messagePage({
      title: 'Already linked',
      user,
      message:
        'That sign-in belongs to another WompLand account. Sign in with it to use that account instead.',
      next: { href: '/account', label: 'Back to your account' },
    }),
    409,
  );
}

/** The first usable name the sign-in service offers. People can change it from /account. */
function displayName(profile: UpstreamProfile): string {
  const candidates = [profile.name, profile.username, profile.verifiedEmails[0]?.split('@')[0]];
  for (const candidate of candidates) {
    const name = candidate === undefined ? undefined : parseDisplayName(candidate);
    if (name !== undefined) return name;
  }
  return 'Womper';
}

export function signInFailed(c: Context, message: string, status: 400 | 403 | 502 = 400) {
  return c.html(
    messagePage({ title: 'Sign-in failed', message, next: { href: '/login', label: 'Try again' } }),
    status,
  );
}
