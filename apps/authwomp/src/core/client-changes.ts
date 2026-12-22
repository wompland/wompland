import type { DestinationName, WompScope } from '@wompland/domain';
import { SCOPES } from './claims.ts';
import type { AppRequest } from './client-document.ts';
import type { Client, ClientApi } from './client.ts';
import { DESTINATION_NAMES, isDestinationName, isWompScope, meaningOf } from './destinations.ts';

/** One thing an app asks for that is not approved. `from` is what is approved in its place now. */
export type Change =
  | { kind: 'name'; from: string; to: string }
  | { kind: 'redirect'; to: string }
  | { kind: 'home'; from: string | null; to: string }
  | { kind: 'logo'; from: string | null; to: string }
  | { kind: 'api'; from: ClientApi | null; to: ClientApi }
  | { kind: 'scope'; to: WompScope }
  | { kind: 'connection' };

/** What an app asks for, next to what an admin approved. */
export interface Review {
  /** What approving would do, in a fixed order, so that two reviews can be compared. */
  changes: Change[];
  /** Womps it asks something of that are not set up here. Nobody can approve that yet. */
  missingWomps: DestinationName[];
  /** Scopes and APIs that this AuthWomp does not know, such as those of a newer womp. */
  unknown: string[];
}

export interface Reviewed {
  client: Client;
  request: AppRequest;
  /** Where the document came from, which is also the address of the app's API. */
  origin: string;
  /** The APIs that approved apps offer. */
  installed: ReadonlySet<DestinationName>;
}

/** The APIs that the apps registered here offer. */
export function installedApis(clients: Client[]): Set<DestinationName> {
  return new Set(clients.flatMap(({ api }) => api?.destination ?? []));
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
    ],
    missingWomps: DESTINATION_NAMES.filter((name) => missing.has(name)),
    unknown: unknownIn(request),
  };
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
  }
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

function unknownIn({ scopes, api }: AppRequest): string[] {
  const claimScopes: readonly string[] = SCOPES;
  const unknown = scopes.filter((scope) => !isWompScope(scope) && !claimScopes.includes(scope));
  if (api !== undefined && !isDestinationName(api)) unknown.push(api);
  return [...new Set(unknown)];
}
