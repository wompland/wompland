import type { AppScope, DestinationName, PersonScope, WompScope } from '@wompland/domain';
import { OAuthError } from './errors.ts';

/** Whether a token names a person, or only the app that asked for it. */
export type TokenKind = 'person' | 'app';

/** Where a token works: at a womp, or at AuthWomp itself, which no app can claim to be. */
export type TokenDestination = DestinationName | 'authwomp';

export interface ScopeMeaning {
  destination: TokenDestination;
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
  'opmlwomp.lists.read': {
    destination: 'opmlwomp',
    kind: 'person',
    allows: 'Read your lists, private ones included',
  },
  'opmlwomp.lists.write': {
    destination: 'opmlwomp',
    kind: 'person',
    allows: 'Create lists, and change their feeds and folders',
  },
  'opmlwomp.lists.share': {
    destination: 'opmlwomp',
    kind: 'person',
    allows: 'Let another womp read one of your private lists',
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
  'riverwomp.list-uses.read': {
    destination: 'riverwomp',
    kind: 'person',
    allows: 'See which of your OpmlWomp lists you have rivers of',
  },
  'riverwomp.rivers.read': {
    destination: 'riverwomp',
    kind: 'person',
    allows: 'Read your rivers and their posts and icons, private ones included',
  },
  'riverwomp.rivers.write': {
    destination: 'riverwomp',
    kind: 'person',
    allows: 'Create private rivers, and remove them',
  },
  'readerwomp.list-uses.read': {
    destination: 'readerwomp',
    kind: 'person',
    allows: 'See which of your OpmlWomp lists you read',
  },
  'sitewomp.sites.read': {
    destination: 'sitewomp',
    kind: 'person',
    allows: 'See your sites and read their files',
  },
  'sitewomp.sites.write': {
    destination: 'sitewomp',
    kind: 'person',
    allows: 'Change and delete the files of your sites, and put that live',
  },
  'pinwomp.pins.read': {
    destination: 'pinwomp',
    kind: 'person',
    allows: 'See your pins and tags, except private pins',
  },
  'pinwomp.pins.write': {
    destination: 'pinwomp',
    kind: 'person',
    allows: 'Add, change and delete your pins and tags, except private pins',
  },
  'riverwomp.lists.notify': {
    destination: 'riverwomp',
    kind: 'app',
    allows: 'Say that a list changed',
  },
  'authwomp.people.email': {
    destination: 'authwomp',
    kind: 'app',
    allows: 'Email people who may use it, with the templates that it may send',
  },
};

export const DESTINATION_LABELS: Record<DestinationName, string> = {
  opmlwomp: 'OpmlWomp',
  tubewomp: 'TubeWomp',
  riverwomp: 'RiverWomp',
  readerwomp: 'ReaderWomp',
  sitewomp: 'SiteWomp',
  pinwomp: 'PinWomp',
};

export function labelOf(destination: TokenDestination): string {
  return destination === 'authwomp' ? 'AuthWomp' : DESTINATION_LABELS[destination];
}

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

/** The scopes a sign-in asks for that a person can grant, whether or not the app may have them. */
export function personScopesIn(requested: string): WompScope[] {
  const names = new Set(requested.split(' '));
  return WOMP_SCOPES.filter((scope) => names.has(scope) && meaningOf(scope).kind === 'person');
}

export interface TokenScopeRequest {
  destination: TokenDestination;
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
