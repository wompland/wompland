import { log } from '@wompland/telemetry';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import { emailOf } from '../core/profile.ts';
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
import { userMayUse } from './apps.ts';
import { appBearerOf, bearerOf, invalidToken } from './bearer.ts';
import type { Mailer } from './mail/mailer.ts';
import { MailError } from './mail/mailer.ts';
import type { TemplateEmailResult } from './metrics.ts';
import type { TemplateSender } from './store/template-sends.ts';
import { TEMPLATE_SEND_MEMORY_MS } from './store/template-sends.ts';

/** How a send that got as far as its template ended. Every kind but `sent` is an error code. */
type Outcome =
  | { result: 'sent' }
  | { result: 'app_not_allowed' }
  | { result: 'unknown_person' }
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
  unknown_person: 404,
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

/** Who asked for a send, and whom it is about. */
interface Asked {
  client: Client;
  /** Undefined when an app named someone who does not exist or may not use it. */
  user: User | undefined;
  by: 'person' | 'app';
}

/** What one send works with, once the token, the mailer and the template are known. */
interface Send {
  deps: AppDeps;
  mailer: Mailer;
  asked: Asked;
  template: EmailTemplate;
}

/**
 * POST /email/:key: fills in an admin's template with the caller's values and
 * the token's person and app, then sends it.
 */
export async function sendTemplateEmail(c: Context, deps: AppDeps): Promise<Response> {
  const bearer = bearerOf(c, deps);
  if (bearer === undefined) return invalidToken(c);
  return sendAsked(c, deps, { client: bearer.client, user: bearer.user, by: 'person' });
}

/**
 * POST /people/:id/email/:key: the same for an app that has something to say
 * while the person is away. It names them by the `sub` it knows, and never
 * learns their address.
 */
export async function sendTemplateEmailTo(c: Context, deps: AppDeps): Promise<Response> {
  const client = await appBearerOf(c, deps, 'authwomp.people.email');
  if (client === undefined) return invalidToken(c);
  const person = deps.store.accounts.find(c.req.param('id') ?? '');
  const user = person !== undefined && userMayUse(deps, person, client) ? person : undefined;
  return sendAsked(c, deps, { client, user, by: 'app' });
}

async function sendAsked(c: Context, deps: AppDeps, asked: Asked): Promise<Response> {
  if (deps.mailer === undefined) return c.json({ error: 'mail_unavailable' }, 503);
  const key = c.req.param('key') ?? '';
  const template = deps.store.emailTemplates.find(key);
  if (template === undefined) return c.json({ error: 'unknown_template', key }, 404);
  const outcome = await send({ deps, mailer: deps.mailer, asked, template }, await jsonBody(c));
  deps.metrics.templateEmail(template.key, outcome.result);
  return answer(c, outcome);
}

/** Checks who may send what before anything that reveals the template's fields or its people. */
async function send({ deps, mailer, asked, template }: Send, body: unknown): Promise<Outcome> {
  const { user, client, by } = asked;
  if (!maySend(asked, template)) return { result: 'app_not_allowed' };
  if (user === undefined) return { result: 'unknown_person' };
  const builtIns = builtInValuesOf(deps, user, client);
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
  const sender = { userId: user.id, key: template.key };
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
  if (by === 'person' && template.addSenderTo !== undefined) {
    deps.store.groups.addMember(template.addSenderTo, user.id);
  }
  return { result: 'sent' };
}

/**
 * An app by itself writes only to the person. To a fixed address it would look as if the person had
 * asked for the email, and the limits for each person would not protect that inbox.
 */
function maySend({ client, by }: Asked, { allowedClientIds, to }: EmailTemplate): boolean {
  const goesOnlyToPerson = to.signedInUser && to.addresses.length === 0;
  return allowedClientIds.includes(client.id) && (by === 'person' || goesOnlyToPerson);
}

function answer(c: Context, outcome: Outcome): Response {
  const { result, ...details } = outcome;
  if (outcome.result === 'rate_limited') c.header('Retry-After', String(outcome.retryAfter));
  const body = result === 'sent' ? { sent: true } : { error: result, ...details };
  return c.json(body, STATUS[result]);
}

function builtInValuesOf(deps: AppDeps, user: User, client: Client): BuiltInValues {
  return {
    'user.name': user.name,
    'user.email': emailOf(user, deps.store.accounts.listIdentities(user.id)),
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
