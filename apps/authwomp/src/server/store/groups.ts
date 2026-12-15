import type { Group } from '../../core/access.ts';
import { STARTING_GROUPS } from '../../core/access.ts';
import type { GroupId, UserId } from '../../core/ids.ts';
import { newGroupId } from '../../core/ids.ts';
import { NotFoundError } from '../errors.ts';
import type { Database } from './database.ts';
import { groupRowSchema } from './rows.ts';

/** Groups and who is in them. */
export class GroupStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(): Group[] {
    return this.#db
      .prepare('SELECT * FROM user_groups ORDER BY rowid')
      .all()
      .map((row) => groupRowSchema.parse(row));
  }

  get(id: string): Group {
    const row = this.#db.prepare('SELECT * FROM user_groups WHERE id = ?').get(id);
    if (row === undefined) throw new NotFoundError(`No group with id ${id}`);
    return groupRowSchema.parse(row);
  }

  findByName(name: string): Group | undefined {
    const row = this.#db.prepare('SELECT * FROM user_groups WHERE name = ?').get(name);
    return row === undefined ? undefined : groupRowSchema.parse(row);
  }

  create(name: string): Group {
    const group: Group = { id: newGroupId(), name, isDefault: false };
    this.#db
      .prepare('INSERT INTO user_groups (id, name, is_default) VALUES (?, ?, 0)')
      .run(group.id, group.name);
    return group;
  }

  rename(id: GroupId, name: string): void {
    this.get(id);
    this.#db.prepare('UPDATE user_groups SET name = ? WHERE id = ?').run(name, id);
  }

  /** Makes this the group new accounts join, in place of the one before it. */
  setDefault(id: GroupId): void {
    this.get(id);
    this.#db.transaction(() => {
      this.#db.prepare('UPDATE user_groups SET is_default = 0 WHERE is_default = 1').run();
      this.#db.prepare('UPDATE user_groups SET is_default = 1 WHERE id = ?').run(id);
    });
  }

  /** Deletes the group, its memberships and the access it gave. The default group stays. */
  delete(id: GroupId): void {
    this.#db.prepare('DELETE FROM user_groups WHERE id = ? AND is_default = 0').run(id);
  }

  /** Which groups each person is in; a person in none has no entry. */
  idsByUser(): Map<UserId, GroupId[]> {
    const byUser = new Map<UserId, GroupId[]>();
    for (const row of this.#db.prepare('SELECT user_id, group_id FROM group_members').all()) {
      const userId = row['user_id'] as UserId;
      byUser.set(userId, [...(byUser.get(userId) ?? []), row['group_id'] as GroupId]);
    }
    return byUser;
  }

  idsOf(userId: UserId): GroupId[] {
    return this.#db
      .prepare('SELECT group_id FROM group_members WHERE user_id = ?')
      .all(userId)
      .map((row) => row['group_id'] as GroupId);
  }

  /** The names of the groups `userId` is in. */
  namesOf(userId: UserId): string[] {
    return this.#db
      .prepare(
        `SELECT name FROM user_groups JOIN group_members ON group_members.group_id = user_groups.id
         WHERE group_members.user_id = ?`,
      )
      .all(userId)
      .map((row) => row['name'] as string);
  }

  /** Puts `userId` in the group. Already being in it, or the group being gone, is fine. */
  addMember(groupId: GroupId, userId: UserId): void {
    this.#db
      .prepare(
        `INSERT OR IGNORE INTO group_members (group_id, user_id)
         SELECT id, ? FROM user_groups WHERE id = ?`,
      )
      .run(userId, groupId);
  }

  setFor(userId: UserId, groupIds: GroupId[]): void {
    this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM group_members WHERE user_id = ?').run(userId);
      const add = this.#db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)');
      for (const groupId of new Set(groupIds)) add.run(groupId, userId);
    });
  }

  /** Makes the starting groups when there are none, and puts everyone already here in the default one. */
  addStartingGroups(): void {
    if (this.list().length > 0) return;
    this.#db.transaction(() => {
      const [first] = STARTING_GROUPS.map((name) => this.create(name));
      if (first === undefined) return;
      this.#db.prepare('UPDATE user_groups SET is_default = 1 WHERE id = ?').run(first.id);
      this.#db
        .prepare('INSERT INTO group_members (group_id, user_id) SELECT ?, id FROM users')
        .run(first.id);
    });
  }
}
