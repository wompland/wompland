import { Database } from '@wompland/sqlite';

/**
 * Brings a database from before TubeWomp numbered its migrations to where the first one starts.
 * Migrations are plain SQL, which cannot ask what a table has. Never add to this: a new change
 * is a migration.
 */
export function updateUnnumberedDatabase(path: string): void {
  const db = new Database(path, { migrations: [] });
  try {
    if (db.get('SELECT 1 FROM schema_migrations') !== undefined) return;
    db.transaction(() => {
      addMissingColumn(db, 'runs', 'pipe_fingerprint TEXT');
      addMissingColumn(db, 'runs', 'block_definitions TEXT');
      addMissingColumn(db, 'http_cache', 'used_at TEXT');
      addMissingColumn(db, 'pipes', "owner TEXT NOT NULL DEFAULT 'local'");
      keyPublishedByPipe(db);
    });
  } finally {
    db.close();
  }
}

/** Leaves a table that is not there to the first migration. */
function addMissingColumn(db: Database, table: string, definition: string): void {
  const [column] = definition.split(' ');
  const columns = db.all('SELECT name FROM pragma_table_info(?)', table).map(({ name }) => name);
  if (columns.length === 0 || columns.includes(column)) return;
  db.run(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
}

/** Slugs were once unique across every pipe; now each pipe's slugs are its own. */
function keyPublishedByPipe(db: Database): void {
  const key = db.all("SELECT name FROM pragma_table_info('published') WHERE pk > 0");
  if (key.length !== 1) return;
  db.run('ALTER TABLE published RENAME TO published_by_slug');
  db.run(`CREATE TABLE published (
    pipe_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    content_type TEXT NOT NULL,
    body TEXT NOT NULL,
    run_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (pipe_id, slug)
  )`);
  db.run(`INSERT INTO published (pipe_id, slug, content_type, body, run_id, updated_at)
    SELECT pipe_id, slug, content_type, body, run_id, updated_at FROM published_by_slug`);
  db.run('DROP TABLE published_by_slug');
}
