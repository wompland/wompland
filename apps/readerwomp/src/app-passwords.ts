import { createHash, createHmac, randomBytes } from 'node:crypto';

/** What one app of a person signs in with. The secret itself is shown once and not kept. */
export interface AppPassword {
  id: number;
  /** What the person calls it, mostly after the app and the device. */
  name: string;
  createdAt: Date;
  lastUsedAt: Date | undefined;
}

/** What the database keeps to recognize a password, and the token that an app gets for it. */
export interface PasswordHashes {
  password: string;
  token: string;
}

/** Without letters that look like digits, because people type it over on a phone. */
const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz';
/** Each letter is 5 random bits, so this is 140 bits. */
const LENGTH = 28;

/** Such as `k3m9-x0ab-…`, in groups of four. */
export function newPassword(): string {
  const letters = Array.from(randomBytes(LENGTH), (byte) => LETTERS[byte % LETTERS.length]);
  return letters.join('').replace(/.{4}(?!$)/g, '$&-');
}

export function hashesOf(password: string): PasswordHashes {
  return { password: hashOfPassword(password), token: hashOfToken(tokenFor(password)) };
}

/**
 * What an app sends with each request after it signed in. It is made from the password, so it works
 * as long as the password does, and is letters that every app reads, `-` and `_`.
 */
export function tokenFor(password: string): string {
  return createHmac('sha256', typed(password)).update('readerwomp app token').digest('base64url');
}

export const hashOfPassword = (password: string) => sha256(typed(password));
export const hashOfToken = (token: string) => sha256(token);

/** A phone can put a capital first, and people leave out the dashes. */
const typed = (password: string) => password.toLowerCase().replaceAll(/[\s-]/g, '');

/** Fast, because nobody can try out 140 random bits. A slow hash is for passwords people choose. */
const sha256 = (text: string) => createHash('sha256').update(text).digest('base64url');
