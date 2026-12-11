import type { ClientId, UserId } from './ids.ts';

export interface Client {
  id: ClientId;
  name: string;
  /** Exact match, no wildcards. */
  redirectUris: string[];
  /** null for a public client, which authenticates with PKCE alone. */
  secretHash: string | null;
  createdBy: UserId;
  createdAt: string;
}
