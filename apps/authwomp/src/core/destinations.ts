import type { AppScope, DestinationName, PersonScope, WompScope } from '@wompland/domain';
import { OAuthError } from './errors.ts';

/** Whether a token names a person, or only the app that asked for it. */
export type TokenKind = 'person' | 'app';

export interface ScopeMeaning {
  destination: DestinationName;
  kind: TokenKind;
  /** What it lets an app do, in words for the person it is about. */
  allows: string;
}

const MEANINGS: Record<PersonScope, ScopeMeaning & { kind: 'person' }> &
  Record<AppScope, ScopeMeaning & { kind: 'app' }> = {
  'opmlwomp.titles.read': {
    destination: 'opmlwomp',
    kind: 'person',
    allows: 'See the names and addresses of your lists',
  },
  'opmlwomp.shared-lists.read': {
    destination: 'opmlwomp',
    kind: 'app',
    allows: 'Read the private lists that are shared with it',
  },
  'tubewomp.titles.read': {
    destination: 'tubewomp',
    kind: 'person',
    allows: 'See the names and addresses of the OPML lists you publish',
  },
};

export const DESTINATION_LABELS: Record<DestinationName, string> = {
  opmlwomp: 'OpmlWomp',
  tubewomp: 'TubeWomp',
};

export function isWompScope(name: string): name is WompScope {
  return Object.hasOwn(MEANINGS, name);
}

export function isDestinationName(name: string): name is DestinationName {
  return Object.hasOwn(DESTINATION_LABELS, name);
}

export const WOMP_SCOPES = Object.keys(MEANINGS).filter(isWompScope);
export const DESTINATION_NAMES = Object.keys(DESTINATION_LABELS).filter(isDestinationName);

export function meaningOf(scope: WompScope): ScopeMeaning {
  return MEANINGS[scope];
}

/** The scopes a sign-in grants: those it asks for that a person can grant and the app may have. */
export function scopesToGrant(requested: string, mayAskFor: WompScope[]): WompScope[] {
  const names = new Set(requested.split(' '));
  return mayAskFor.filter((scope) => names.has(scope) && meaningOf(scope).kind === 'person');
}

export interface TokenScopeRequest {
  destination: DestinationName;
  kind: TokenKind;
  /** The `scope` parameter. Without it, the token gets all of `allowed` that fits. */
  requested: string | undefined;
  allowed: WompScope[];
}

/** The scopes of a token for one destination. Refuses the request when any scope does not fit. */
export function scopesForToken(request: TokenScopeRequest): WompScope[] {
  const fitting = request.allowed.filter((scope) => {
    const { destination, kind } = meaningOf(scope);
    return destination === request.destination && kind === request.kind;
  });
  const names = request.requested?.split(' ').filter((name) => name !== '') ?? fitting;
  const scopes = fitting.filter((scope) => names.includes(scope));
  if (scopes.length === 0 || scopes.length !== new Set(names).size) {
    throw new OAuthError('invalid_scope', 'This app may not have what it asked for there.');
  }
  return scopes;
}
