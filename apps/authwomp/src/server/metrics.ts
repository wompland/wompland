import type { Counter, Meter } from '@opentelemetry/api';
import type { AccountDecision, ProviderId } from '../core/account.ts';
import type { TemplateKey } from '../core/email-template.ts';
import { isAgent } from '../core/agent.ts';
import type { Client } from '../core/client.ts';
import type { TokenDestination } from '../core/destinations.ts';
import type { OAuthErrorCode } from '../core/errors.ts';

export type SignInMethod = ProviderId | 'passkey';
export type SignInResult = AccountDecision['kind'] | 'failed';
export type EmailLinkResult = 'sent' | 'limited' | 'failed';
/** `sent`, or the error code that the request to send answered with. */
export type TemplateEmailResult =
  | 'sent'
  | 'app_not_allowed'
  | 'unknown_person'
  | 'missing_user_field'
  | 'invalid_fields'
  | 'rate_limited'
  | 'mail_failed';

/** What /authorize answered a `prompt=none` request with. */
export type SilentSignInResult =
  | 'code'
  | 'login_required'
  | 'account_selection_required'
  | 'interaction_required'
  | 'consent_required'
  | 'access_denied';

/**
 * What AuthWomp counts. No attribute names a person: methods, results,
 * client ids and template keys only.
 */
export class AuthMetrics {
  readonly #signIns: Counter;
  readonly #emailLinks: Counter;
  readonly #tokens: Counter;
  readonly #templateEmails: Counter;
  readonly #silentSignIns: Counter;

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
    this.#templateEmails = meter.createCounter('authwomp.template_emails', {
      description: 'Template emails apps asked to send, by template and result',
    });
    this.#silentSignIns = meter.createCounter('authwomp.silent_sign_ins', {
      description: 'prompt=none authorization requests, by client and result',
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

  /** Counts all agents as one, because people can connect any number of them. */
  destinationTokenIssued(client: Client, destination: TokenDestination): void {
    const client_id = isAgent(client) ? 'agent' : client.id;
    this.#tokens.add(1, { result: 'issued', client_id, destination });
  }

  tokenRefused(error: OAuthErrorCode): void {
    this.#tokens.add(1, { result: error });
  }

  silentSignIn(clientId: string, result: SilentSignInResult): void {
    this.#silentSignIns.add(1, { result, client_id: clientId });
  }

  templateEmail(key: TemplateKey, result: TemplateEmailResult): void {
    this.#templateEmails.add(1, { template: key, result });
  }
}
