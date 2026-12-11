import { z } from 'zod';
import type { Identity, Passkey, User } from '../core/account.ts';
import { PROVIDER_IDS } from '../core/account.ts';
import { SCOPES } from '../core/claims.ts';
import type { Client } from '../core/client.ts';
import type { ClientId, UserId } from '../core/ids.ts';
import type { CodeGrant, TokenGrant } from './store.ts';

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
const optionalText = z
  .string()
  .nullable()
  .transform((text) => text ?? undefined);

export const userRowSchema: z.ZodType<User, unknown> = z
  .object({
    id: userId,
    name: z.string(),
    picture: optionalText,
    is_admin: z.number(),
    created_at: z.string(),
  })
  .transform((row) => {
    const user: User = {
      id: row.id,
      name: row.name,
      isAdmin: row.is_admin === 1,
      createdAt: row.created_at,
    };
    if (row.picture !== undefined) user.picture = row.picture;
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

export const clientRowSchema: z.ZodType<Client, unknown> = z
  .object({
    id: clientId,
    name: z.string(),
    redirect_uris: jsonColumn(z.array(z.string())),
    secret_hash: z.string().nullable(),
    created_by: userId,
    created_at: z.string(),
  })
  .transform((row) => ({
    id: row.id,
    name: row.name,
    redirectUris: row.redirect_uris,
    secretHash: row.secret_hash,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }));

export const codeRowSchema: z.ZodType<CodeGrant, unknown> = z
  .object({
    client_id: clientId,
    user_id: userId,
    redirect_uri: z.string(),
    scopes,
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
      codeChallenge: row.code_challenge,
      authTime: row.auth_time,
    };
    if (row.nonce !== undefined) grant.nonce = row.nonce;
    return grant;
  });

export const tokenRowSchema: z.ZodType<TokenGrant, unknown> = z
  .object({ client_id: clientId, user_id: userId, scopes })
  .transform((row) => ({ clientId: row.client_id, userId: row.user_id, scopes: row.scopes }));
