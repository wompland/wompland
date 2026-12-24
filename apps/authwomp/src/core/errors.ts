export type OAuthErrorCode =
  | 'access_denied'
  | 'account_selection_required'
  | 'consent_required'
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'invalid_scope'
  | 'invalid_target'
  | 'invalid_token'
  | 'interaction_required'
  | 'login_required'
  | 'unauthorized_client'
  | 'unsupported_response_type'
  | 'unsupported_grant_type';

/**
 * An OAuth error response. `redirectable` is false when the client or its
 * redirect URI cannot be trusted, so the error must be shown, not sent back.
 */
export class OAuthError extends Error {
  readonly code: OAuthErrorCode;
  readonly redirectable: boolean;

  constructor(code: OAuthErrorCode, description: string, redirectable = false) {
    super(description);
    this.code = code;
    this.redirectable = redirectable;
  }
}
