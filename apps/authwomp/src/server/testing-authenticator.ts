import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_ATTESTED_CREDENTIAL = 0x40;

/**
 * A software passkey for tests: it makes real ES256 WebAuthn responses with
 * "none" attestation, as a platform authenticator would. It reports user
 * verification (a PIN or biometric check) while `userVerified` is true.
 */
export class TestAuthenticator {
  readonly credentialId = randomBytes(16).toString('base64url');
  readonly #origin: string;
  readonly #privateKey: KeyObject;
  readonly #publicKey: KeyObject;
  userVerified = true;
  #counter = 0;

  constructor(origin: string) {
    this.#origin = origin;
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.#privateKey = privateKey;
    this.#publicKey = publicKey;
  }

  register(options: { challenge: string; rp: { id?: string } }) {
    const clientDataJSON = this.#clientData('webauthn.create', options.challenge);
    const credentialId = Buffer.from(this.credentialId, 'base64url');
    const authData = Buffer.concat([
      this.#rpIdHash(options.rp.id),
      Buffer.from([this.#userFlags() | FLAG_ATTESTED_CREDENTIAL]),
      this.#signCount(),
      Buffer.alloc(16),
      Buffer.from([credentialId.length >> 8, credentialId.length & 0xff]),
      credentialId,
      this.#cosePublicKey(),
    ]);
    const attestationObject = isoCBOR.encode(
      new Map<string, string | Map<string, string> | Uint8Array>([
        ['fmt', 'none'],
        ['attStmt', new Map<string, string>()],
        ['authData', authData],
      ]),
    );
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        attestationObject: Buffer.from(attestationObject).toString('base64url'),
        transports: ['internal'],
      },
      clientExtensionResults: {},
    };
  }

  authenticate(options: { challenge: string; rpId?: string }) {
    this.#counter += 1;
    const clientDataJSON = this.#clientData('webauthn.get', options.challenge);
    const authData = Buffer.concat([
      this.#rpIdHash(options.rpId),
      Buffer.from([this.#userFlags()]),
      this.#signCount(),
    ]);
    const signed = Buffer.concat([authData, createHash('sha256').update(clientDataJSON).digest()]);
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authData.toString('base64url'),
        signature: sign('sha256', signed, this.#privateKey).toString('base64url'),
      },
      clientExtensionResults: {},
    };
  }

  #userFlags(): number {
    return FLAG_USER_PRESENT | (this.userVerified ? FLAG_USER_VERIFIED : 0);
  }

  #clientData(type: string, challenge: string): Buffer {
    return Buffer.from(
      JSON.stringify({ type, challenge, origin: this.#origin, crossOrigin: false }),
    );
  }

  #rpIdHash(rpId: string | undefined): Buffer {
    return createHash('sha256')
      .update(rpId ?? '')
      .digest();
  }

  #signCount(): Buffer {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.#counter);
    return count;
  }

  #cosePublicKey(): Uint8Array {
    const jwk = this.#publicKey.export({ format: 'jwk' });
    return isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x ?? '', 'base64url')],
        [-3, Buffer.from(jwk.y ?? '', 'base64url')],
      ]),
    );
  }
}
