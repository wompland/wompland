import type { PersonScope } from '@wompland/domain';

/** Something ReaderWomp asks to do at another womp for a person. */
interface Permission {
  scope: PersonScope;
  womp: 'OpmlWomp' | 'RiverWomp';
  /** In words for the person. */
  allows: string;
}

const PERMISSIONS: Permission[] = [
  { scope: 'opmlwomp.lists.read', womp: 'OpmlWomp', allows: 'read your lists' },
  { scope: 'opmlwomp.lists.write', womp: 'OpmlWomp', allows: 'create and change your lists' },
  { scope: 'opmlwomp.lists.share', womp: 'OpmlWomp', allows: 'let RiverWomp read a private list' },
  { scope: 'riverwomp.rivers.read', womp: 'RiverWomp', allows: 'read your rivers' },
  {
    scope: 'riverwomp.rivers.write',
    womp: 'RiverWomp',
    allows: 'create private rivers, and remove them',
  },
];

/** Everything a connection asks for. */
export const CONNECTION_SCOPES = PERMISSIONS.map(({ scope }) => scope);

/** What choosing or creating a list takes. */
export const LIST_SCOPES: PersonScope[] = ['opmlwomp.lists.read', 'opmlwomp.lists.write'];

/** What a connection with `scopes` cannot do, such as “OpmlWomp: read your lists”. */
export function missingFrom(scopes: PersonScope[]): string[] {
  return PERMISSIONS.filter(({ scope }) => !scopes.includes(scope)).map(
    ({ womp, allows }) => `${womp}: ${allows}`,
  );
}
