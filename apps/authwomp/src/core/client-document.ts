import { z } from 'zod';
import type { ClientKey } from './client-authentication.ts';
import { parseClientKey } from './client-authentication.ts';
import type { Client } from './client.ts';
import { assertRedirectUri, InvalidClientError } from './client.ts';
import { CONNECT_SCOPE } from './connection.ts';
import type { ClientId } from './ids.ts';
import { parseDisplayName } from './profile.ts';

/** Where a womp publishes its document, on its own origin. */
export const DOCUMENT_PATH = '/auth/client.json';

/** An app's document, read and checked. It is a request, and gives the app nothing. */
export interface AppRequest {
  name: string;
  homeUrl: string;
  logoUrl?: string;
  redirectUris: string[];
  /** Every scope but `offline_access`, also those that this AuthWomp does not know. */
  scopes: string[];
  /** Whether it asks to keep connections. */
  connects: boolean;
  /** The name of the API it offers, also one that this AuthWomp does not know. */
  api?: string;
  /** The keys it wants to prove itself with. Empty when it uses a secret. */
  keys: ClientKey[];
}

/** What AuthWomp last saw at an app's own address. What an admin approved is in the client itself. */
export interface StoredDocument {
  clientId: ClientId;
  /** An origin with no trailing slash, as an admin typed it. */
  address: string;
  /** The last document that could be used, as it was read. */
  text?: string;
  /** When it was asked for. */
  readAt?: string;
  /** Set while the document cannot be read or used. */
  failure?: DocumentFailure;
}

export interface DocumentFailure {
  since: string;
  reason: string;
}

/** A document cannot be used at all. The message says why, for an admin. */
export class InvalidDocumentError extends Error {}

/** RFC 6749, section 3.3. */
const SCOPE_TOKEN = /^[\x21\x23-\x5B\x5D-\x7E]+$/;

/** The names of RFC 7591. Fields that are not here are ignored, as it says. */
const documentSchema = z.object({
  client_id: z.string(),
  client_name: z.string(),
  client_uri: z.string(),
  logo_uri: z.string().optional(),
  redirect_uris: z.array(z.string()).min(1),
  scope: z.string(),
  wompland_api: z.string().regex(SCOPE_TOKEN).optional(),
  jwks: z.object({ keys: z.array(z.looseObject({})) }).optional(),
});

/** Which app a document has to be for, and the origin it came from. */
export interface DocumentSource {
  clientId: ClientId;
  origin: string;
}

/** Reads an app's document. Throws an InvalidDocumentError when any of it cannot be used. */
export function parseClientDocument(text: string, source: DocumentSource): AppRequest {
  const document = parseFields(text, documentSchema);
  if (document.client_id !== source.clientId) {
    throw new InvalidDocumentError(`It is for another client id, ${start(document.client_id)}.`);
  }
  const scopes = document.scope.split(' ').filter((scope) => scope !== '');
  if (!scopes.every((scope) => SCOPE_TOKEN.test(scope))) {
    throw new InvalidDocumentError('A scope in it has characters that no scope may have.');
  }
  const request: AppRequest = {
    name: parseName(document.client_name),
    homeUrl: urlOn(source.origin, document.client_uri),
    redirectUris: [...new Set(document.redirect_uris)].map((uri) => redirectOn(source.origin, uri)),
    scopes: scopes.filter((scope) => scope !== CONNECT_SCOPE),
    connects: scopes.includes(CONNECT_SCOPE),
    keys: parseKeys(document.jwks?.keys ?? []),
  };
  if (document.logo_uri !== undefined) request.logoUrl = urlOn(source.origin, document.logo_uri);
  if (document.wompland_api !== undefined) request.api = document.wompland_api;
  return request;
}

/** What is in one document and not in the one before it, and the other way around, in words. */
export function differencesBetween(before: AppRequest, after: AppRequest): string[] {
  const [old, current] = [new Set(partsOf(before)), new Set(partsOf(after))];
  return [
    ...[...old.difference(current)].map((part) => `no longer lists ${part}`),
    ...[...current.difference(old)].map((part) => `now lists ${part}`),
  ];
}

function partsOf(request: AppRequest): string[] {
  const { name, homeUrl, logoUrl, redirectUris, scopes, connects, api, keys } = request;
  const parts = [`the name ${name}`, `the home page ${homeUrl}`];
  if (logoUrl !== undefined) parts.push(`the logo ${logoUrl}`);
  parts.push(...redirectUris.map((uri) => `the redirect URI ${uri}`));
  parts.push(...scopes.map((scope) => `the scope ${scope}`));
  if (connects) parts.push(`the scope ${CONNECT_SCOPE}`);
  if (api !== undefined) parts.push(`the API ${api}`);
  parts.push(...keys.map(({ kid }) => `the key ${kid}`));
  return parts;
}

/** Why the app may not have the name or the API it asks for, when another app has it. */
export function conflictOf(
  { name, api }: AppRequest,
  { clientId, origin }: DocumentSource,
  clients: Client[],
): string | undefined {
  for (const other of clients.filter(({ id }) => id !== clientId)) {
    if (isSameName(other.name, name)) return `Another app is named ${other.name}.`;
    if (api === undefined || other.api === undefined) continue;
    if (other.api.destination === api) return `${other.name} already offers the API ${api}.`;
    if (other.api.address === origin) return `${other.name} already has an API at ${origin}.`;
  }
  return undefined;
}

/** Whether people would take the two names for the same one. */
export function isSameName(a: string, b: string): boolean {
  const plain = (name: string) => name.normalize('NFKC').toLowerCase();
  return plain(a) === plain(b);
}

/** Enough of a value to recognize it in a message, which also goes to the log, on one line. */
export function start(value: string): string {
  const line = value.replaceAll(/\p{C}/gu, ' ');
  return line.length > 100 ? `${line.slice(0, 100)}…` : line;
}

/** The fields of a document that `schema` knows. */
export function parseFields<T>(text: string, schema: z.ZodType<T, unknown>): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new InvalidDocumentError('It is not JSON.');
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    const fields = new Set(result.error.issues.map(({ path }) => path[0] ?? 'the document'));
    throw new InvalidDocumentError(`Missing or wrong in it: ${[...fields].join(', ')}.`);
  }
  return result.data;
}

/** The keys that this AuthWomp can use. It leaves out other kinds, which a newer womp may add. */
function parseKeys(jwks: object[]): ClientKey[] {
  // `d` is the private half of a key pair, and `k` is a shared key.
  if (jwks.some((jwk) => 'd' in jwk || 'k' in jwk)) {
    throw new InvalidDocumentError('It shows a private key to everyone. Replace that key.');
  }
  try {
    const keys = jwks.flatMap((jwk) => parseClientKey(jwk) ?? []);
    return [...new Map(keys.map((key) => [key.kid, key])).values()];
  } catch {
    throw new InvalidDocumentError('A key in it cannot be used.');
  }
}

/** Characters that show nothing. The last is a braille pattern without dots. */
const INVISIBLE = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** Invisible characters are refused, because they could make a name look like another app's. */
export function parseName(raw: string): string {
  const name = parseDisplayName(raw);
  if (name === undefined || INVISIBLE.test(name)) {
    throw new InvalidDocumentError('The name in it cannot be used.');
  }
  return name;
}

function urlOn(origin: string, text: string): string {
  const url = URL.parse(text);
  // The origin of a blob: address is the one inside it.
  const isOwn = url?.origin === origin && url.protocol !== 'blob:';
  if (!isOwn || url.username !== '' || url.password !== '') {
    throw new InvalidDocumentError(`An address in it is not on ${origin}: ${start(text)}`);
  }
  return url.href;
}

/** Sign-ins must name a redirect URI exactly, so it is kept as it is written. */
export function redirectOn(origin: string, uri: string): string {
  if (urlOn(origin, uri) !== uri) {
    throw new InvalidDocumentError(`A redirect URI in it is not written in full: ${start(uri)}`);
  }
  try {
    assertRedirectUri(uri);
  } catch (error) {
    if (!(error instanceof InvalidClientError)) throw error;
    throw new InvalidDocumentError(error.message);
  }
  return uri;
}
