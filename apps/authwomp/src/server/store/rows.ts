import { z } from 'zod';
import type { Group } from '../../core/access.ts';
import type { Identity, Passkey, User } from '../../core/account.ts';
import { PROVIDER_IDS } from '../../core/account.ts';
import { SCOPES } from '../../core/claims.ts';
import type { StoredDocument } from '../../core/client-document.ts';
import type { Authentication, ClientKey } from '../../core/client-authentication.ts';
import type { Client } from '../../core/client.ts';
import type { AgentGrant } from '../../core/agent.ts';
import type { Connection } from '../../core/connection.ts';
import { isDestinationName, isWompScope } from '../../core/destinations.ts';
import type { EmailTemplate, TemplateKey } from '../../core/email-template.ts';
import type { ClientId, GroupId, UserId } from '../../core/ids.ts';
import type { CodeGrant, RefreshGrant, TokenGrant } from './grants.ts';
import type { StoredSigningKey } from './signing-keys.ts';

/** A TEXT column holding JSON that must match `schema`. */
function jsonColumn<T>(schema: z.ZodType<T, unknown>) {
  return z
    .string()
    .transform((text) => JSON.parse(text) as unknown)
    .pipe(schema);
}

const userId = z.string().transform((id) => id as UserId);
const clientId = z.string().transform((id) => id as ClientId);
const scopes = jsonColumn(z.array(z.enum(SCOPES)));
/** A scope that this version does not know is left out, so that it can never be granted. */
const wompScopes = jsonColumn(z.array(z.string())).transform((names) => names.filter(isWompScope));
const optionalText = z
  .string()
  .nullable()
  .transform((text) => text ?? undefined);

/** An RSA key. `d` is there, with its companions, only while the private half is kept. */
export const rsaJwkSchema = z.looseObject({
  kty: z.literal('RSA'),
  n: z.string(),
  e: z.string(),
  d: z.string().exactOptional(),
});
export type RsaJwk = z.infer<typeof rsaJwkSchema>;

export const signingKeyRowSchema: z.ZodType<StoredSigningKey, unknown> = z
  .object({
    kid: z.string(),
    private_jwk: jsonColumn(rsaJwkSchema),
    created_at: z.string(),
    signs_from: z.number(),
  })
  .transform((row) => ({
    kid: row.kid,
    jwk: row.private_jwk,
    // A key from before keys could be rotated has 0 there, and signed from the day it was made.
    signsFrom: row.signs_from || Date.parse(row.created_at),
  }));

export const userRowSchema: z.ZodType<User, unknown> = z
  .object({
    id: userId,
    name: z.string(),
    username: optionalText,
    picture: optionalText,
    primary_email: optionalText,
    is_admin: z.number(),
    created_at: z.string(),
    blocked_at: optionalText,
  })
  .transform((row) => {
    const user: User = {
      id: row.id,
      name: row.name,
      isAdmin: row.is_admin === 1,
      createdAt: row.created_at,
    };
    if (row.username !== undefined) user.username = row.username;
    if (row.picture !== undefined) user.picture = row.picture;
    if (row.primary_email !== undefined) user.primaryEmail = row.primary_email;
    if (row.blocked_at !== undefined) user.blockedAt = row.blocked_at;
    return user;
  });

export const identityRowSchema: z.ZodType<Identity, unknown> = z
  .object({
    user_id: userId,
    provider: z.enum(PROVIDER_IDS),
    subject: z.string(),
    verified_emails: jsonColumn(z.array(z.string())),
    username: optionalText,
    profile_url: optionalText,
    created_at: z.string(),
    last_used_at: z.string(),
  })
  .transform((row) => {
    const identity: Identity = {
      userId: row.user_id,
      provider: row.provider,
      subject: row.subject,
      verifiedEmails: row.verified_emails,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    };
    if (row.username !== undefined) identity.username = row.username;
    if (row.profile_url !== undefined) identity.profileUrl = row.profile_url;
    return identity;
  });

export const passkeyRowSchema: z.ZodType<Passkey, unknown> = z
  .object({
    credential_id: z.string(),
    user_id: userId,
    public_key: z.instanceof(Uint8Array).transform((bytes) => new Uint8Array(bytes)),
    counter: z.number(),
    transports: jsonColumn(z.array(z.string())),
    name: z.string(),
    created_at: z.string(),
  })
  .transform((row) => ({
    credentialId: row.credential_id,
    userId: row.user_id,
    publicKey: row.public_key,
    counter: row.counter,
    transports: row.transports,
    name: row.name,
    createdAt: row.created_at,
  }));

const groupId = z.string().transform((id) => id as GroupId);

export const groupRowSchema: z.ZodType<Group, unknown> = z
  .object({ id: groupId, name: z.string(), is_default: z.number() })
  .transform((row) => ({ id: row.id, name: row.name, isDefault: row.is_default === 1 }));

/** `group_ids`, `may_ask_for` and `keys` are not columns: the store's query gathers them from other tables. */
export const clientRowSchema: z.ZodType<Client, unknown> = z
  .object({
    id: clientId,
    name: z.string(),
    redirect_uris: jsonColumn(z.array(z.string())),
    secret_hash: z.string().nullable(),
    access: z.enum(['everyone', 'groups']),
    group_ids: jsonColumn(z.array(groupId)),
    home_url: optionalText,
    logo_url: optionalText,
    api_destination: optionalText,
    api_address: optionalText,
    may_ask_for: wompScopes,
    keys: jsonColumn(z.array(z.object({ kid: z.string(), x: z.string(), y: z.string() }))),
    may_connect: z.number(),
    part_of_wompland: z.number(),
    created_by: userId,
    created_at: z.string(),
  })
  .transform((row) => {
    const client: Client = {
      id: row.id,
      name: row.name,
      redirectUris: row.redirect_uris,
      authentication: authenticationOf(row.secret_hash, row.keys),
      access:
        row.access === 'everyone'
          ? { kind: 'everyone' }
          : { kind: 'groups', groupIds: row.group_ids },
      mayAskFor: row.may_ask_for,
      mayConnect: row.may_connect === 1,
      isPartOfWompLand: row.part_of_wompland === 1,
      createdBy: row.created_by,
      createdAt: row.created_at,
    };
    const { api_destination: destination, api_address: address } = row;
    if (destination !== undefined && isDestinationName(destination) && address !== undefined) {
      client.api = { destination, address };
    }
    if (row.home_url !== undefined) client.homeUrl = row.home_url;
    if (row.logo_url !== undefined) client.logoUrl = row.logo_url;
    return client;
  });

/**
 * A secret wins over keys that are still there. An AuthWomp from before there were keys may have
 * given the app one, after a rollback.
 */
function authenticationOf(secretHash: string | null, keys: ClientKey[]): Authentication {
  if (secretHash === null) return { kind: 'public' };
  return secretHash === '' ? { kind: 'keys', keys } : { kind: 'secret', hash: secretHash };
}

export const clientDocumentRowSchema: z.ZodType<StoredDocument, unknown> = z
  .object({
    client_id: clientId,
    address: z.string(),
    document: optionalText,
    read_at: optionalText,
    failing_since: optionalText,
    failure: optionalText,
  })
  .transform((row) => {
    const stored: StoredDocument = { clientId: row.client_id, address: row.address };
    if (row.document !== undefined) stored.text = row.document;
    if (row.read_at !== undefined) stored.readAt = row.read_at;
    if (row.failing_since !== undefined) {
      stored.failure = { since: row.failing_since, reason: row.failure ?? '' };
    }
    return stored;
  });

export const codeRowSchema: z.ZodType<CodeGrant, unknown> = z
  .object({
    client_id: clientId,
    user_id: userId,
    redirect_uri: z.string(),
    scopes,
    womp_scopes: wompScopes,
    connects: z.number(),
    resource: optionalText,
    nonce: optionalText,
    code_challenge: z.string(),
    auth_time: z.number(),
  })
  .transform((row) => {
    const grant: CodeGrant = {
      clientId: row.client_id,
      userId: row.user_id,
      redirectUri: row.redirect_uri,
      scopes: row.scopes,
      wompScopes: row.womp_scopes,
      connects: row.connects === 1,
      codeChallenge: row.code_challenge,
      authTime: row.auth_time,
    };
    if (row.nonce !== undefined) grant.nonce = row.nonce;
    if (row.resource !== undefined) grant.resource = row.resource;
    return grant;
  });

export const tokenRowSchema: z.ZodType<TokenGrant, unknown> = z
  .object({ client_id: clientId, user_id: userId, scopes, code_hash: z.string() })
  .transform((row) => ({
    clientId: row.client_id,
    userId: row.user_id,
    scopes: row.scopes,
    codeHash: row.code_hash,
  }));

export const refreshRowSchema: z.ZodType<RefreshGrant, unknown> = z
  .object({
    client_id: clientId,
    user_id: userId,
    scopes,
    womp_scopes: wompScopes,
    auth_time: z.number(),
    code_hash: z.string(),
  })
  .transform((row) => ({
    clientId: row.client_id,
    userId: row.user_id,
    scopes: row.scopes,
    wompScopes: row.womp_scopes,
    authTime: row.auth_time,
    codeHash: row.code_hash,
  }));

export const connectionRowSchema: z.ZodType<Connection, unknown> = z
  .object({
    user_id: userId,
    client_id: clientId,
    womp_scopes: wompScopes,
    connected_at: z.string(),
    last_used_at: optionalText,
  })
  .transform((row) => {
    const connection: Connection = {
      userId: row.user_id,
      clientId: row.client_id,
      wompScopes: row.womp_scopes,
      connectedAt: row.connected_at,
    };
    if (row.last_used_at !== undefined) connection.lastUsedAt = row.last_used_at;
    return connection;
  });

/** A grant with what tells its refresh tokens apart. */
export interface StoredAgentGrant {
  grant: AgentGrant;
  tokenHash: string;
  previousHash: string | undefined;
  renewalKey: string;
  renewedAt: number;
}

export const agentGrantRowSchema: z.ZodType<StoredAgentGrant, unknown> = z
  .object({
    id: z.string(),
    user_id: userId,
    client_id: clientId,
    resource: z.string(),
    womp_scopes: wompScopes,
    token_hash: z.string(),
    previous_hash: optionalText,
    renewal_key: z.string(),
    renewed_at: z.number(),
    connected_at: z.string(),
    last_used_at: optionalText,
  })
  .transform((row) => {
    const grant: AgentGrant = {
      id: row.id,
      userId: row.user_id,
      clientId: row.client_id,
      resource: row.resource,
      wompScopes: row.womp_scopes,
      connectedAt: row.connected_at,
    };
    if (row.last_used_at !== undefined) grant.lastUsedAt = row.last_used_at;
    return {
      grant,
      tokenHash: row.token_hash,
      previousHash: row.previous_hash,
      renewalKey: row.renewal_key,
      renewedAt: row.renewed_at,
    };
  });

/** `client_ids` is not a column: the store's query gathers it from email_template_clients. */
export const emailTemplateRowSchema: z.ZodType<EmailTemplate, unknown> = z
  .object({
    key: z.string().transform((key) => key as TemplateKey),
    subject: z.string(),
    body: z.string(),
    to_addresses: jsonColumn(z.array(z.string())),
    to_signed_in_user: z.number(),
    reply_to_signed_in_user: z.number(),
    client_ids: jsonColumn(z.array(clientId)),
    add_sender_to: groupId.nullable(),
  })
  .transform((row) => {
    const template: EmailTemplate = {
      key: row.key,
      subject: row.subject,
      body: row.body,
      to: { addresses: row.to_addresses, signedInUser: row.to_signed_in_user === 1 },
      replyToSignedInUser: row.reply_to_signed_in_user === 1,
      allowedClientIds: row.client_ids,
    };
    if (row.add_sender_to !== null) template.addSenderTo = row.add_sender_to;
    return template;
  });
