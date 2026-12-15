import { log } from '@wompland/telemetry';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { latestVerifiedEmail } from '../core/claims.ts';
import type {
  BuiltInField,
  BuiltInValues,
  EmailTemplate,
  RenderedEmail,
} from '../core/email-template.ts';
import {
  InvalidFieldsError,
  parseCallerValues,
  renderTemplate,
  requiredUserFields,
} from '../core/email-template.ts';
import type { AppDeps } from './app.ts';
import type { Bearer } from './bearer.ts';
import { bearerOf, invalidToken } from './bearer.ts';
import type { Mailer } from './mail/mailer.ts';
import { MailError } from './mail/mailer.ts';
import type { TemplateEmailResult } from './metrics.ts';
import type { TemplateSender } from './store/template-sends.ts';
import { TEMPLATE_SEND_MEMORY_MS } from './store/template-sends.ts';

/** How a send that got as far as its template ended. Every kind but `sent` is an error code. */
type Outcome =
  | { result: 'sent' }
  | { result: 'app_not_allowed' }
  | { result: 'missing_user_field'; field: BuiltInField }
  | {
      result: 'invalid_fields';
      missing: string[];
      unexpected: string[];
      tooLong: string[];
      notString: string[];
    }
  | { result: 'rate_limited'; retryAfter: number }
  | { result: 'mail_failed' };

const STATUS: Record<TemplateEmailResult, ContentfulStatusCode> = {
  sent: 202,
  app_not_allowed: 403,
  missing_user_field: 422,
  invalid_fields: 400,
  rate_limited: 429,
  mail_failed: 502,
};

const MINUTE = 60_000;

/** Limits per person and template, so an app cannot be used to flood an inbox. */
const TEMPLATE_SEND_LIMITS = [
  { max: 1, withinMs: MINUTE },
  { max: 5, withinMs: TEMPLATE_SEND_MEMORY_MS },
];

/** What one send works with, once the token, the mailer and the template are known. */
interface Send {
  deps: AppDeps;
  mailer: Mailer;
  bearer: Bearer;
  template: EmailTemplate;
}

/**
 * POST /email/:key: fills in an admin's template with the caller's values and
 * the token's person and app, then sends it. Who may send what is checked
 * before anything that reveals the template's fields.
 */
export async function sendTemplateEmail(c: Context, deps: AppDeps): Promise<Response> {
  const bearer = bearerOf(c, deps);
  if (bearer === undefined) return invalidToken(c);
  if (deps.mailer === undefined) return c.json({ error: 'mail_unavailable' }, 503);
  const key = c.req.param('key') ?? '';
  const template = deps.store.emailTemplates.find(key);
  if (template === undefined) return c.json({ error: 'unknown_template', key }, 404);
  const outcome = await send({ deps, mailer: deps.mailer, bearer, template }, await jsonBody(c));
  deps.metrics.templateEmail(template.key, outcome.result);
  return answer(c, outcome);
}

async function send({ deps, mailer, bearer, template }: Send, body: unknown): Promise<Outcome> {
  if (!template.allowedClientIds.includes(bearer.client.id)) return { result: 'app_not_allowed' };
  const builtIns = builtInValuesOf(deps, bearer);
  const field = requiredUserFields(template).find((name) => builtIns[name] === undefined);
  if (field !== undefined) return { result: 'missing_user_field', field };
  let values: Record<string, string>;
  try {
    values = parseCallerValues(template, body);
  } catch (error) {
    if (!(error instanceof InvalidFieldsError)) throw error;
    const { missing, unexpected, tooLong, notString } = error;
    return { result: 'invalid_fields', missing, unexpected, tooLong, notString };
  }
  const sender = { userId: bearer.user.id, key: template.key };
  const wait = waitBeforeSending(deps, sender);
  if (wait > 0) return { result: 'rate_limited', retryAfter: Math.ceil(wait / 1000) };
  const email = renderTemplate(template, { ...builtIns, ...values });
  const sendId = deps.store.templateSends.record(sender);
  try {
    await sendToEach(mailer, envelopeOf(template, builtIns['user.email']), email);
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    log.error(`Template email ${template.key} not sent`, error);
    deps.store.templateSends.forget(sendId);
    return { result: 'mail_failed' };
  }
  if (template.addSenderTo !== undefined) {
    deps.store.groups.addMember(template.addSenderTo, bearer.user.id);
  }
  return { result: 'sent' };
}

function answer(c: Context, outcome: Outcome): Response {
  const { result, ...details } = outcome;
  if (outcome.result === 'rate_limited') c.header('Retry-After', String(outcome.retryAfter));
  const body = result === 'sent' ? { sent: true } : { error: result, ...details };
  return c.json(body, STATUS[result]);
}

function builtInValuesOf(deps: AppDeps, { user, client }: Bearer): BuiltInValues {
  return {
    'user.name': user.name,
    'user.email': latestVerifiedEmail(deps.store.accounts.listIdentities(user.id)),
    'user.username': user.username,
    'app.name': client.name,
  };
}

/** The request's JSON, or undefined when it has none or it does not parse. */
async function jsonBody(c: Context): Promise<unknown> {
  try {
    return JSON.parse(await c.req.text()) as unknown;
  } catch {
    return undefined;
  }
}

/** Milliseconds until the sender is under every limit again; 0 when they are now. */
function waitBeforeSending(deps: AppDeps, sender: TemplateSender): number {
  const waits = TEMPLATE_SEND_LIMITS.map(({ max, withinMs }) => {
    const oldestThatCounts = deps.store.templateSends.sentWithin(sender, withinMs).at(-max);
    return oldestThatCounts === undefined ? 0 : oldestThatCounts + withinMs - deps.now();
  });
  return Math.max(0, ...waits);
}

interface Envelope {
  to: string[];
  replyTo: string | undefined;
}

/** `userEmail` is set whenever the template needs it, since requiredUserFields was checked first. */
function envelopeOf(template: EmailTemplate, userEmail: string | undefined): Envelope {
  const signedInUser = template.to.signedInUser && userEmail !== undefined ? [userEmail] : [];
  return {
    to: [...new Set([...template.to.addresses, ...signedInUser])],
    replyTo: template.replyToSignedInUser ? userEmail : undefined,
  };
}

/** One message for each recipient, so no recipient sees another's address. */
async function sendToEach(mailer: Mailer, envelope: Envelope, email: RenderedEmail) {
  for (const to of envelope.to) {
    const replyTo = envelope.replyTo === undefined ? {} : { replyTo: envelope.replyTo };
    await mailer.send({ to, ...replyTo, ...email });
  }
}
