import { log } from '@wompland/telemetry';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { UpstreamProfile } from '../core/account.ts';
import { safeReturnTo } from '../core/return-to.ts';
import { signInLinkEmail } from '../ui/email.ts';
import { messagePage } from '../ui/layout.ts';
import { emailConfirmPage } from '../ui/login.ts';
import type { AppDeps } from './app.ts';
import { BrowserBinding } from './browser-binding.ts';
import type { SignInTarget } from './complete-sign-in.ts';
import { completeSignIn, signInFailed, signInTargetSchema } from './complete-sign-in.ts';
import { parseEmail, stringField } from './form.ts';
import { MailError } from './mail/mailer.ts';
import type { Sessions } from './session.ts';
import { EMAIL_SEND_MEMORY_MS } from './store/email-sends.ts';

const emailTicketSchema = signInTargetSchema.extend({
  email: z.string(),
  /** The hash of the browser binding cookie of the browser that asked for the link. */
  browser: z.string(),
});

/** Sign-in by a one-time link sent to an email address. */
export function emailLoginRoutes(deps: AppDeps, sessions: Sessions): Hono {
  const routes = new Hono();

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

  return routes;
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
