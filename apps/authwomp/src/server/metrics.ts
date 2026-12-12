import type { Counter, Meter } from '@opentelemetry/api';
import type { AccountDecision, ProviderId } from '../core/account.ts';
import type { OAuthErrorCode } from '../core/errors.ts';

export type SignInMethod = ProviderId | 'passkey';
export type SignInResult = AccountDecision['kind'] | 'failed';
export type EmailLinkResult = 'sent' | 'limited' | 'failed';

/**
 * What AuthWomp counts. No attribute names a person: methods, results and
 * client ids only.
 */
export class AuthMetrics {
  readonly #signIns: Counter;
  readonly #emailLinks: Counter;
  readonly #tokens: Counter;

  constructor(meter: Meter) {
    this.#signIns = meter.createCounter('authwomp.sign_ins', {
      description: 'Sign-ins, links and new accounts, by method and result',
    });
    this.#emailLinks = meter.createCounter('authwomp.email_links', {
      description: 'Email links asked for, by whether they were sent',
    });
    this.#tokens = meter.createCounter('authwomp.tokens', {
      description: 'Token requests from client apps, by result',
    });
  }

  signIn(method: SignInMethod, result: SignInResult): void {
    this.#signIns.add(1, { method, result });
  }

  emailLink(result: EmailLinkResult): void {
    this.#emailLinks.add(1, { result });
  }

  tokenIssued(clientId: string): void {
    this.#tokens.add(1, { result: 'issued', client_id: clientId });
  }

  tokenRefused(error: OAuthErrorCode): void {
    this.#tokens.add(1, { result: error });
  }
}
