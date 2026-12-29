import type { DestinationName, WompScope } from '@wompland/domain';
import { SCOPES } from './claims.ts';
import type { ClientKey } from './client-authentication.ts';
import type { AppRequest, DocumentFailure } from './client-document.ts';
import type { Client, ClientApi } from './client.ts';
import type { TokenDestination } from './destinations.ts';
import { DESTINATION_NAMES, isDestinationName, isWompScope, meaningOf } from './destinations.ts';

/** One thing an app asks for that is not approved. `from` is what is approved in its place now. */
export type Change =
  | { kind: 'name'; from: string; to: string }
  | { kind: 'redirect'; to: string }
  | { kind: 'home'; from: string | null; to: string }
  | { kind: 'logo'; from: string | null; to: string }
  | { kind: 'api'; from: ClientApi | null; to: ClientApi }
  | { kind: 'scope'; to: WompScope }
  | { kind: 'connection' }
  /** `endsSecret` when the app proves itself with a secret now, which then stops working. */
  | { kind: 'key'; endsSecret: boolean; to: ClientKey };

/** One thing that is approved, and that the app no longer asks for. */
export type Unlisted =
  | { kind: 'redirect'; approved: string }
  | { kind: 'api'; approved: ClientApi }
  | { kind: 'scope'; approved: WompScope }
  | { kind: 'connection' }
  | { kind: 'key'; approved: ClientKey };

/** What an app asks for, next to what an admin approved. */
export interface Review {
  /** What approving would do, in a fixed order, so that two reviews can be compared. */
  changes: Change[];
  /** What stays approved until an admin takes it away, because the app may only have gone back. */
  unlisted: Unlisted[];
  /** Womps it asks something of that are not set up here. Nobody can approve that yet. */
  missingWomps: DestinationName[];
  /** Scopes and APIs that this AuthWomp does not know, such as those of a newer womp. */
  unknown: string[];
}

/** How an app that has an address stands. */
export interface DocumentState {
  client: Client;
  /** Undefined while no document of the app could be used. */
  review: Review | undefined;
  failure: DocumentFailure | undefined;
}

export interface Reviewed {
  client: Client;
  request: AppRequest;
  /** Where the document came from, which is also the address of the app's API. */
  origin: string;
  /** The APIs that approved apps offer, and AuthWomp's own. */
  installed: ReadonlySet<TokenDestination>;
}

/** The APIs that the apps registered here offer, and AuthWomp's own. */
export function installedApis(clients: Client[]): Set<TokenDestination> {
  return new Set(['authwomp', ...clients.flatMap(({ api }) => api?.destination ?? [])]);
}

/** Compares what an app asks for with what is approved. What it no longer lists stays approved. */
export function reviewOf({ client, request, origin, installed }: Reviewed): Review {
  const wanted = request.scopes.filter(isWompScope).filter((s) => !client.mayAskFor.includes(s));
  const isInstalled = (scope: WompScope) => installed.has(meaningOf(scope).destination);
  const missing = new Set(
    wanted.filter((s) => !isInstalled(s)).map((s) => meaningOf(s).destination),
  );
  return {
    changes: [
      ...nameChange(client, request),
      ...request.redirectUris
        .filter((uri) => !client.redirectUris.includes(uri))
        .map((to): Change => ({ kind: 'redirect', to })),
      ...addressChange('home', client.homeUrl, request.homeUrl),
      ...addressChange('logo', client.logoUrl, request.logoUrl),
      ...apiChange(client, request, origin),
      ...[...new Set(wanted.filter(isInstalled))].map((to): Change => ({ kind: 'scope', to })),
      ...(request.connects && !client.mayConnect ? [{ kind: 'connection' } as const] : []),
      ...keyChanges(client, request),
    ],
    unlisted: unlistedIn(client, request),
    missingWomps: DESTINATION_NAMES.filter((name) => missing.has(name)),
    unknown: unknownIn(request),
  };
}

/** Whether an admin has something to decide. Nobody can decide about a womp that is not here. */
export function needsAdmin({ changes, unlisted }: Review): boolean {
  return changes.length > 0 || unlisted.length > 0;
}

/**
 * Whether a change needs no admin: another home page or logo on the app's own site. One that was
 * on another site waits, because the app is then moving.
 */
export function appliesByItself(change: Change, origin: string): boolean {
  if (change.kind !== 'home' && change.kind !== 'logo') return false;
  return change.from !== null && new URL(change.from).origin === origin;
}

/** The app as it is once an admin has approved `changes`. */
export function approve(client: Client, changes: Change[]): Client {
  return changes.reduce(applied, client);
}

function applied(client: Client, change: Change): Client {
  switch (change.kind) {
    case 'name':
      return { ...client, name: change.to };
    case 'redirect':
      return { ...client, redirectUris: [...client.redirectUris, change.to] };
    case 'home':
      return { ...client, homeUrl: change.to };
    case 'logo':
      return { ...client, logoUrl: change.to };
    case 'api':
      return { ...client, api: change.to };
    case 'scope':
      return { ...client, mayAskFor: [...client.mayAskFor, change.to] };
    case 'connection':
      return { ...client, mayConnect: true };
    case 'key':
      return withKeys(client, [...approvedKeys(client), change.to]);
  }
}

/** The app as it is once an admin has taken `item` away. */
export function takeAway(client: Client, item: Unlisted): Client {
  switch (item.kind) {
    case 'redirect':
      return {
        ...client,
        redirectUris: client.redirectUris.filter((uri) => uri !== item.approved),
      };
    case 'api': {
      const { api: _, ...rest } = client;
      return rest;
    }
    case 'scope':
      return { ...client, mayAskFor: client.mayAskFor.filter((scope) => scope !== item.approved) };
    case 'connection':
      return { ...client, mayConnect: false };
    case 'key':
      return withKeys(client, without(approvedKeys(client), [item.approved]));
  }
}

function approvedKeys({ authentication }: Client): ClientKey[] {
  return authentication.kind === 'keys' ? authentication.keys : [];
}

/** An app has a secret or keys, never both, so this ends its secret. */
function withKeys(client: Client, keys: ClientKey[]): Client {
  return { ...client, authentication: { kind: 'keys', keys } };
}

function without(keys: ClientKey[], others: ClientKey[]): ClientKey[] {
  return keys.filter(({ kid }) => !others.some((other) => other.kid === kid));
}

function unlistedIn(client: Client, request: AppRequest): Unlisted[] {
  const { api, redirectUris, mayAskFor, mayConnect } = client;
  // An API that takes the place of the approved one is a change, and not here.
  const isReplaced = request.api !== undefined && isDestinationName(request.api);
  return [
    ...redirectUris
      .filter((uri) => !request.redirectUris.includes(uri))
      .map((approved): Unlisted => ({ kind: 'redirect', approved })),
    ...(api === undefined || isReplaced ? [] : [{ kind: 'api', approved: api } as const]),
    ...mayAskFor
      .filter((scope) => !request.scopes.includes(scope))
      .map((approved): Unlisted => ({ kind: 'scope', approved })),
    ...(mayConnect && !request.connects ? [{ kind: 'connection' } as const] : []),
    ...without(approvedKeys(client), request.keys).map((approved): Unlisted => ({
      kind: 'key',
      approved,
    })),
  ];
}

function nameChange(client: Client, { name }: AppRequest): Change[] {
  return client.name === name ? [] : [{ kind: 'name', from: client.name, to: name }];
}

function addressChange(
  kind: 'home' | 'logo',
  approved: string | undefined,
  wanted: string | undefined,
): Change[] {
  if (wanted === undefined || wanted === approved) return [];
  return [{ kind, from: approved ?? null, to: wanted }];
}

function apiChange({ api }: Client, request: AppRequest, address: string): Change[] {
  if (request.api === undefined || !isDestinationName(request.api)) return [];
  if (api?.destination === request.api && api.address === address) return [];
  return [{ kind: 'api', from: api ?? null, to: { destination: request.api, address } }];
}

function keyChanges(client: Client, { keys }: AppRequest): Change[] {
  const endsSecret = client.authentication.kind === 'secret';
  return without(keys, approvedKeys(client)).map((to) => ({ kind: 'key', endsSecret, to }));
}

function unknownIn({ scopes, api }: AppRequest): string[] {
  const claimScopes: readonly string[] = SCOPES;
  const unknown = scopes.filter((scope) => !isWompScope(scope) && !claimScopes.includes(scope));
  if (api !== undefined && !isDestinationName(api)) unknown.push(api);
  return [...new Set(unknown)];
}
