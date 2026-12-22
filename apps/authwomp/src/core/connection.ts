import type { DestinationName, WompScope } from '@wompland/domain';
import type { Client } from './client.ts';
import { DESTINATION_LABELS, DESTINATION_NAMES, meaningOf } from './destinations.ts';
import type { ClientId, UserId } from './ids.ts';

/** The OpenID Connect scope that asks for a grant that lasts while the person is away. */
export const CONNECT_SCOPE = 'offline_access';

/** A person's lasting permission for one app, until they disconnect it. */
export interface Connection {
  userId: UserId;
  clientId: ClientId;
  /** What the person agreed to. An admin may since have taken some of it from the app. */
  wompScopes: WompScope[];
  connectedAt: string;
  lastUsedAt?: string;
}

/** Whether a sign-in that asks for `requested` starts a connection, which a page must ask about first. */
export function startsConnection(requested: string, client: Client, allowed: WompScope[]): boolean {
  return client.mayConnect && allowed.length > 0 && requested.split(' ').includes(CONNECT_SCOPE);
}

export interface PermissionGroup {
  destination: DestinationName;
  label: string;
  /** In words for the person. */
  allows: string[];
}

/** What `scopes` allow, for each womp they are for. */
export function permissionsOf(scopes: WompScope[]): PermissionGroup[] {
  return DESTINATION_NAMES.map((destination) => ({
    destination,
    label: DESTINATION_LABELS[destination],
    allows: scopes.map(meaningOf).flatMap((m) => (m.destination === destination ? m.allows : [])),
  })).filter(({ allows }) => allows.length > 0);
}
