import { z } from 'zod';
import type { ClientId, GroupId } from './ids.ts';

/** A template's name in `POST /email/:key`: a lowercase letter, then letters, digits and hyphens. */
export type TemplateKey = string & { readonly __brand: 'TemplateKey' };

/** Filled in by AuthWomp from the token's person and app; a caller can never set these. */
export const BUILT_IN_FIELDS = ['user.name', 'user.email', 'user.username', 'app.name'] as const;
export type BuiltInField = (typeof BUILT_IN_FIELDS)[number];

/** The built-in values for one send. A person may have no verified email or username yet. */
export type BuiltInValues = Record<BuiltInField, string | undefined>;

export interface EmailTemplate {
  key: TemplateKey;
  /** Plain text with {{placeholders}}. */
  subject: string;
  /** Plain text with {{placeholders}}. */
  body: string;
  /** At least one recipient: the parser refuses a template with none. */
  to: {
    /** Fixed addresses an admin typed. */
    addresses: string[];
    /** The signed-in person's own verified email. */
    signedInUser: boolean;
  };
  replyToSignedInUser: boolean;
  /** The apps that may send it. With none, no app may. */
  allowedClientIds: ClientId[];
  /** The group the person joins once it is sent, if any. */
  addSenderTo?: GroupId;
}

/** What an admin typed into the template form. */
export interface TemplateForm {
  key: string;
  subject: string;
  body: string;
  /** One address per line. */
  toAddresses: string;
  toSignedInUser: boolean;
  replyToSignedInUser: boolean;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export const MAX_CALLER_FIELDS = 50;
export const MAX_VALUE_LENGTH = 10_000;
const MAX_SUBJECT_LENGTH = 200;
const MAX_BODY_LENGTH = 20_000;

const KEY = /^[a-z][a-z0-9-]{0,39}$/;
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;
const FIELD_NAME = /^[a-z][a-z0-9_]*(\.[a-z]+)?$/;

/** What an admin typed cannot be a template. The message says why, for the form. */
export class InvalidTemplateError extends Error {}

/** A caller's values do not fit the template. Each list names the fields with that problem. */
export class InvalidFieldsError extends Error {
  readonly missing: string[];
  readonly unexpected: string[];
  readonly tooLong: string[];
  readonly notString: string[];

  constructor(problems: Omit<InvalidFieldsError, keyof Error>) {
    super('The values do not fit the template');
    this.missing = problems.missing;
    this.unexpected = problems.unexpected;
    this.tooLong = problems.tooLong;
    this.notString = problems.notString;
  }
}

export function isTemplateKey(text: string): text is TemplateKey {
  return KEY.test(text);
}

/** The placeholder names in the subject and body, split into built-ins and the fields callers send. */
export function placeholdersOf(t: Pick<EmailTemplate, 'subject' | 'body'>): {
  builtIn: BuiltInField[];
  caller: string[];
} {
  const names = namesIn(t).filter((name) => FIELD_NAME.test(name));
  return {
    builtIn: BUILT_IN_FIELDS.filter((field) => names.includes(field)),
    caller: names.filter((name) => !name.includes('.')),
  };
}

/** The built-in values a send needs: its placeholders, and the person's email when it goes to or replies to them. */
export function requiredUserFields(t: EmailTemplate): BuiltInField[] {
  const needsEmail = t.to.signedInUser || t.replyToSignedInUser;
  const fields = placeholdersOf(t).builtIn;
  return needsEmail && !fields.includes('user.email') ? [...fields, 'user.email'] : fields;
}

/**
 * The caller's values for the template's fields. A body that is not a JSON
 * object counts as one with no fields. Throws an InvalidFieldsError that
 * lists every field that is missing, unexpected, too long or not a string.
 */
export function parseCallerValues(t: EmailTemplate, body: unknown): Record<string, string> {
  const given = isRecord(body) ? body : {};
  const fields = placeholdersOf(t).caller;
  const problems = {
    missing: fields.filter((name) => !Object.hasOwn(given, name)),
    unexpected: Object.keys(given).filter((name) => !fields.includes(name)),
    tooLong: [] as string[],
    notString: [] as string[],
  };
  const values: Record<string, string> = {};
  for (const name of fields.filter((field) => Object.hasOwn(given, field))) {
    const value = given[name];
    if (typeof value !== 'string') problems.notString.push(name);
    else if (value.length > MAX_VALUE_LENGTH) problems.tooLong.push(name);
    else values[name] = value;
  }
  if (Object.values(problems).some((names) => names.length > 0)) {
    throw new InvalidFieldsError(problems);
  }
  return values;
}

/**
 * Fills in the template. `values` holds the caller's fields and the built-ins.
 * Line breaks in subject values become spaces, so a value cannot add a mail
 * header. The HTML is the escaped text with line breaks as <br>.
 */
export function renderTemplate(
  t: Pick<EmailTemplate, 'subject' | 'body'>,
  values: Record<string, string | undefined>,
): RenderedEmail {
  const subject = fill(t.subject, (name) => valueOf(values, name).replace(/[\r\n]+/g, ' '));
  const text = fill(t.body, (name) => valueOf(values, name));
  return { subject, text, html: escapeHtml(text).replace(/\r?\n/g, '<br>\n') };
}

/** The template an admin typed, without the apps and group it names. Throws an InvalidTemplateError. */
export function parseTemplateForm(
  form: TemplateForm,
): Omit<EmailTemplate, 'allowedClientIds' | 'addSenderTo'> {
  const key = form.key.trim();
  if (!isTemplateKey(key)) {
    throw new InvalidTemplateError(
      'The key must start with a lowercase letter and use only lowercase letters, digits and hyphens, up to 40 characters.',
    );
  }
  const subject = parseText('subject', form.subject.trim(), MAX_SUBJECT_LENGTH);
  const body = parseText('body', form.body.replace(/\r\n/g, '\n'), MAX_BODY_LENGTH);
  assertPlaceholders({ subject, body });
  const addresses = parseAddresses(form.toAddresses);
  if (addresses.length === 0 && !form.toSignedInUser) {
    throw new InvalidTemplateError('Add an address to send to, or send to the signed-in person.');
  }
  return {
    key,
    subject,
    body,
    to: { addresses, signedInUser: form.toSignedInUser },
    replyToSignedInUser: form.replyToSignedInUser,
  };
}

function namesIn(t: Pick<EmailTemplate, 'subject' | 'body'>): string[] {
  const all = [t.subject, t.body].flatMap((text) =>
    [...text.matchAll(PLACEHOLDER)].map((match) => match[1] ?? ''),
  );
  return [...new Set(all)];
}

function fill(text: string, valueFor: (name: string) => string): string {
  return text.replace(PLACEHOLDER, (_match, name: string) => valueFor(name));
}

function valueOf(values: Record<string, string | undefined>, name: string): string {
  const value = values[name];
  if (value === undefined) throw new Error(`No value for {{${name}}}`);
  return value;
}

function parseText(label: string, text: string, max: number): string {
  if (text.trim() === '') throw new InvalidTemplateError(`Write a ${label}.`);
  if (text.length > max) {
    throw new InvalidTemplateError(`Keep the ${label} to ${max.toLocaleString('en')} characters.`);
  }
  return text;
}

function assertPlaceholders(t: Pick<EmailTemplate, 'subject' | 'body'>): void {
  for (const name of namesIn(t)) {
    if (!FIELD_NAME.test(name)) {
      throw new InvalidTemplateError(
        `{{${name}}} is not a field name. Use lowercase letters, digits and underscores, starting with a letter.`,
      );
    }
    if (name.includes('.') && !(BUILT_IN_FIELDS as readonly string[]).includes(name)) {
      throw new InvalidTemplateError(
        `{{${name}}} is not a built-in field. The built-in fields are ${BUILT_IN_FIELDS.join(', ')}.`,
      );
    }
  }
  if (placeholdersOf(t).caller.length > MAX_CALLER_FIELDS) {
    throw new InvalidTemplateError(`Use at most ${MAX_CALLER_FIELDS} fields.`);
  }
}

function parseAddresses(text: string): string[] {
  const lines = text
    .split(/\s+/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  for (const line of lines) {
    if (!z.email().safeParse(line).success) {
      throw new InvalidTemplateError(`${line} is not an email address.`);
    }
  }
  return [...new Set(lines.map((line) => line.toLowerCase()))];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
