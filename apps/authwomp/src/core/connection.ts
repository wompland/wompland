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
  /** What it was started with. An admin may since have taken some of it from the app. */
  wompScopes: WompScope[];
  connectedAt: string;
  lastUsedAt?: string;
}

/** Whether a sign-in that asks for `requested` starts a connection, which a page asks about first when the app is not part of WompLand. */
export function startsConnection(requested: string, client: Client, allowed: WompScope[]): boolean {
  return client.mayConnect && allowed.length > 0 && requested.split(' ').includes(CONNECT_SCOPE);
}

/**
 * What `connection` lets the app do, as far as the app may still have it. Nobody was asked about
 * the scopes of an app that is part of WompLand, so it has every one that an admin approves,
 * also later.
 */
export function scopesOf(connection: Connection, client: Client): WompScope[] {
  return client.isPartOfWompLand ? client.mayAskFor : connection.wompScopes;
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
