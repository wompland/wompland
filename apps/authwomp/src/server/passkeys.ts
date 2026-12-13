import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { z } from 'zod';
import type { User } from '../core/account.ts';
import type { UserId } from '../core/ids.ts';
import type { Store } from './store/store.ts';

/** A passkey ceremony failed: a stale ticket, an unknown passkey or a bad signature. */
export class PasskeyError extends Error {}

/** What the browser posts back: the ticket that holds the challenge, and the WebAuthn response. */
export const passkeyResponseSchema = z.object({
  ticket: z.string(),
  response: z.looseObject({ id: z.string() }),
  name: z.string().max(60).optional(),
  returnTo: z.string().optional(),
});
export type PasskeyResponse = z.infer<typeof passkeyResponseSchema>;

const registerTicketSchema = z.object({ challenge: z.string(), userId: z.string() });
const signInTicketSchema = z.object({ challenge: z.string() });

/** The WebAuthn relying party: AuthWomp's own origin. */
export class Passkeys {
  readonly #store: Store;
  readonly #origin: string;
  readonly #rpID: string;

  constructor(store: Store, issuer: string) {
    this.#store = store;
    this.#origin = new URL(issuer).origin;
    this.#rpID = new URL(issuer).hostname;
  }

  async registrationOptions(
    user: User,
  ): Promise<{ ticket: string; options: PublicKeyCredentialCreationOptionsJSON }> {
    const options = await generateRegistrationOptions({
      rpName: 'WompLand',
      rpID: this.#rpID,
      userName: user.name,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      excludeCredentials: this.#store.accounts.listPasskeys(user.id).map((passkey) => ({
        id: passkey.credentialId,
        transports: passkey.transports as AuthenticatorTransport[],
      })),
      // A discoverable credential lets sign-in start without a username.
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    const ticket = this.#store.tickets.create('passkey-register', {
      challenge: options.challenge,
      userId: user.id,
    });
    return { ticket, options };
  }

  async register(user: User, posted: PasskeyResponse): Promise<void> {
    const ticket = registerTicketSchema.safeParse(
      this.#store.tickets.take('passkey-register', posted.ticket),
    );
    if (!ticket.success || ticket.data.userId !== user.id) {
      throw new PasskeyError('This passkey request has expired. Please try again.');
    }
    const result = await verifyRegistrationResponse({
      response: posted.response as unknown as RegistrationResponseJSON,
      expectedChallenge: ticket.data.challenge,
      expectedOrigin: this.#origin,
      expectedRPID: this.#rpID,
      requireUserVerification: true,
    }).catch((error: unknown) => {
      throw new PasskeyError('The passkey could not be verified.', { cause: error });
    });
    if (!result.verified) throw new PasskeyError('The passkey could not be verified.');
    const { credential } = result.registrationInfo;
    this.#store.accounts.addPasskey({
      credentialId: credential.id,
      userId: user.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports ?? [],
      name: posted.name?.trim() || 'Passkey',
    });
  }

  async signInOptions(): Promise<{
    ticket: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }> {
    const options = await generateAuthenticationOptions({
      rpID: this.#rpID,
      userVerification: 'required',
    });
    const ticket = this.#store.tickets.create('passkey-signin', { challenge: options.challenge });
    return { ticket, options };
  }

  /** Verifies a passkey sign-in and returns the passkey's owner. */
  async signIn(posted: PasskeyResponse): Promise<UserId> {
    const ticket = signInTicketSchema.safeParse(
      this.#store.tickets.take('passkey-signin', posted.ticket),
    );
    if (!ticket.success) throw new PasskeyError('This sign-in has expired. Please try again.');
    const passkey = this.#store.accounts.findPasskey(posted.response.id);
    if (passkey === undefined) throw new PasskeyError('That passkey is not registered here.');
    const result = await verifyAuthenticationResponse({
      response: posted.response as unknown as AuthenticationResponseJSON,
      expectedChallenge: ticket.data.challenge,
      expectedOrigin: this.#origin,
      expectedRPID: this.#rpID,
      credential: {
        id: passkey.credentialId,
        publicKey: passkey.publicKey,
        counter: passkey.counter,
        transports: passkey.transports,
      },
      requireUserVerification: true,
    }).catch((error: unknown) => {
      throw new PasskeyError('The passkey could not be verified.', { cause: error });
    });
    if (!result.verified) throw new PasskeyError('The passkey could not be verified.');
    this.#store.accounts.updatePasskeyCounter(
      passkey.credentialId,
      result.authenticationInfo.newCounter,
    );
    return passkey.userId;
  }
}
