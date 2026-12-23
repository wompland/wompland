import type { DatabaseSync } from 'node:sqlite';

import { MIGRATIONS } from '../../src/db/schema.ts';

/** The version of the migration that added private rivers. */
const PRIVATE_RIVERS = MIGRATIONS.findIndex((sql) => sql.includes('private_rivers')) + 1;

/** Makes the database what a version from before private rivers left. */
export function withoutPrivateRivers(db: DatabaseSync): void {
  db.exec(`DROP VIEW all_rivers;
    DROP TABLE private_rivers;
    ALTER TABLE rivers DROP COLUMN made_by;
    ALTER TABLE feed_aliases DROP COLUMN is_public;
    DELETE FROM schema_migrations WHERE version = ${PRIVATE_RIVERS}`);
}
