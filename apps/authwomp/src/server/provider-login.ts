import { log } from '@wompland/telemetry';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { UpstreamProfile } from '../core/account.ts';
import { randomToken } from '../core/ids.ts';
import { pkceChallenge } from '../core/pkce.ts';
import { safeReturnTo } from '../core/return-to.ts';
import type { AppDeps } from './app.ts';
import { BrowserBinding } from './browser-binding.ts';
import type { SignInTarget } from './complete-sign-in.ts';
import { completeSignIn, signInFailed, signInTargetSchema } from './complete-sign-in.ts';
import { stringField } from './form.ts';
import type { OAuthProvider } from './providers/provider.ts';
import { UpstreamError } from './providers/provider.ts';
import type { Sessions } from './session.ts';

const oauthTicketSchema = signInTargetSchema.extend({
  provider: z.string(),
  /** The hash of the browser binding cookie. */
  browser: z.string(),
  codeVerifier: z.string(),
});
type OAuthTicket = z.infer<typeof oauthTicketSchema>;

/** Sign-in with another service, such as GitHub: there, and back through the callback. */
export function providerLoginRoutes(deps: AppDeps, sessions: Sessions): Hono {
  const routes = new Hono();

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
    const { ticket, startedHere } = takeOAuthTicket(c, deps);
    if (ticket?.provider !== provider.id) {
      return signInFailed(c, 'This sign-in has expired or was already used. Please start again.');
    }
    if (!startedHere) {
      const message =
        'This sign-in was started in another browser. Please start again in this one.';
      return signInFailed(c, message, 403);
    }
    const code = c.req.query('code');
    if (code === undefined) return signInFailed(c, `${provider.label} did not sign you in.`);
    const profile = await fetchProfile(deps, provider, { code, codeVerifier: ticket.codeVerifier });
    if (profile === undefined) {
      const message = `${provider.label} could not confirm who you are. Please try again.`;
      return signInFailed(c, message, 502);
    }
    return completeSignIn(c, { deps, sessions }, profile, ticket);
  });

  return routes;
}

/** Redeems the ticket the callback names. `startedHere` is whether this browser asked for it. */
function takeOAuthTicket(
  c: Context,
  deps: AppDeps,
): { ticket: OAuthTicket | undefined; startedHere: boolean } {
  const { data: ticket } = oauthTicketSchema.safeParse(
    deps.store.tickets.take('oauth', c.req.query('state') ?? ''),
  );
  const binding = new BrowserBinding(deps.issuer);
  const startedHere = ticket !== undefined && binding.holds(c, 'oauth', ticket.browser);
  // Only this sign-in's own callback clears the cookie, so a forged one cannot cancel it.
  if (startedHere) binding.release(c, 'oauth');
  return { ticket, startedHere };
}

/** What the service says about the person, or undefined when it fails us. */
async function fetchProfile(
  deps: AppDeps,
  provider: OAuthProvider,
  grant: { code: string; codeVerifier: string },
): Promise<UpstreamProfile | undefined> {
  try {
    return await provider.fetchProfile(grant.code, callbackUrl(deps, provider), grant.codeVerifier);
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
    log.error(`Sign-in with ${provider.label} failed`, error);
    deps.metrics.signIn(provider.id, 'failed');
    return undefined;
  }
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
