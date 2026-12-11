export const SCOPES = ['openid', 'profile', 'email'] as const;
export type Scope = (typeof SCOPES)[number];
