import type { User } from './account.ts';
import type { GroupId } from './ids.ts';

/** People who may use the same apps, such as Guest, Standard or Premium. A person can be in several. */
export interface Group {
  id: GroupId;
  name: string;
  /** New accounts join the default group. There is always exactly one. */
  isDefault: boolean;
}

/** Who may sign in to an app. `groups` with no ids is closed to everyone but admins. */
export type AppAccess = { kind: 'everyone' } | { kind: 'groups'; groupIds: GroupId[] };

/** An app as a menu shows it. */
export interface MenuApp {
  name: string;
  url: string;
  logo?: string;
}

export const GROUP_NAME_MAX = 40;

/** The groups a new AuthWomp starts with. Admins can rename, add and delete them. */
export const STARTING_GROUPS = ['Guest', 'Standard', 'Premium'] as const;

/**
 * Whether `user`, in the groups `memberOf`, may use an app. No one may while
 * they are blocked. Admins may use
 * every app: they could add themselves to any group anyway, and it lets them
 * try a new app before they open it.
 */
export function mayUse(user: User, memberOf: GroupId[], access: AppAccess): boolean {
  if (user.blockedAt !== undefined) return false;
  if (user.isAdmin || access.kind === 'everyone') return true;
  return access.groupIds.some((id) => memberOf.includes(id));
}

/** The group name an admin typed, tidied, or undefined when it is empty or too long. */
export function parseGroupName(text: string): string | undefined {
  const name = text.trim().replace(/\s+/g, ' ');
  return name === '' || name.length > GROUP_NAME_MAX ? undefined : name;
}
