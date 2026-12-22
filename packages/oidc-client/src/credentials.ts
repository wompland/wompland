import { SignJWT } from 'jose';
import type { OidcConfig } from './config.ts';
import type { ClientKey } from './own-secrets.ts';

/** What a request to the token endpoint carries to prove which womp sent it. */
export interface Proof {
  headers?: Record<string, string>;
  form?: Record<string, string>;
}

/** One way in which a womp can prove itself to the provider. */
interface Credential {
  /** As the provider's `token_endpoint_auth_methods_supported` calls it. */
  method: 'client_secret_basic' | 'private_key_jwt';
  prove: () => Promise<Proof>;
}

/** Long enough to arrive, and short enough to be worth nothing to someone who finds it in a log. */
const ASSERTION_LIFETIME_SECONDS = 60;

/**
 * How a womp proves itself: with its secret, or with one of its keys. The provider takes one of
 * them, and which one changes when an admin approves a key there. The womp cannot see that, so it
 * tries the others when the provider does not know it, and then stays with the one that worked.
 */
export class Credentials {
  #credentials: Credential[];

  constructor(config: OidcConfig, seconds: () => number) {
    const { clientSecret, clientKeys = [] } = config;
    this.#credentials = clientKeys.map((key) => ({
      method: 'private_key_jwt',
      prove: () => assertionOf(config, key, seconds()),
    }));
    // First, so that a womp with a secret works as before at a provider that knows nothing of keys.
    if (clientSecret !== undefined) {
      const proof = {
        headers: { authorization: basicAuthorization(config.clientId, clientSecret) },
      };
      this.#credentials.unshift({
        method: 'client_secret_basic',
        prove: () => Promise.resolve(proof),
      });
    }
  }

  /**
   * Sends a request with each credential in turn, until the provider knows the womp. Asks whether
   * the provider `takesKeys` only when it is a key's turn.
   */
  async send(
    takesKeys: () => Promise<boolean>,
    request: (proof: Proof) => Promise<Response>,
  ): Promise<Response> {
    let refused: Response | undefined;
    let keysAreTaken: boolean | undefined;
    for (const credential of this.#credentials) {
      if (credential.method === 'private_key_jwt') {
        keysAreTaken ??= await takesKeys();
        if (!keysAreTaken) continue;
      }
      const response = await request(await credential.prove());
      if (!(await refusesClient(response))) {
        this.#prefer(credential);
        return response;
      }
      refused = response;
    }
    if (refused === undefined) {
      throw new Error('The provider takes no keys, so set OIDC_CLIENT_ID and OIDC_CLIENT_SECRET');
    }
    return refused;
  }

  #prefer(credential: Credential): void {
    if (this.#credentials[0] === credential) return;
    this.#credentials = [credential, ...this.#credentials.filter((one) => one !== credential)];
  }
}

/** Whether the provider does not know the womp, which says nothing about the person or the token. */
export async function refusesClient(response: Response): Promise<boolean> {
  if (response.status !== 400 && response.status !== 401) return false;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  return (
    typeof body === 'object' && body !== null && 'error' in body && body.error === 'invalid_client'
  );
}

/** A statement, signed with the womp's key, that it is this client (RFC 7523, section 2.2). */
async function assertionOf(
  { clientId, issuer }: OidcConfig,
  { kid, ...key }: ClientKey,
  now: number,
): Promise<Proof> {
  const assertion = await new SignJWT({ jti: crypto.randomUUID() })
    .setProtectedHeader({ alg: 'ES256', kid })
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience(issuer)
    .setIssuedAt(now)
    .setExpirationTime(now + ASSERTION_LIFETIME_SECONDS)
    .sign(key);
  return {
    form: {
      client_id: clientId,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: assertion,
    },
  };
}

/** client_secret_basic form-encodes the id and secret before joining them (RFC 6749, section 2.3.1). */
function basicAuthorization(clientId: string, clientSecret: string): string {
  const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
  return `Basic ${btoa(`${encode(clientId)}:${encode(clientSecret)}`)}`;
}
