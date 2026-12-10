import { DatabaseSync } from 'node:sqlite';
import type { Fingerprint } from '../core/fingerprint.ts';
import type { Pipe, PipeDraft, PipeId, Slug } from '../core/pipe.ts';
import { publishSlugs } from '../core/pipe.ts';
import type { Run, RunId } from '../core/run.ts';
import { ConflictError, NotFoundError } from './errors.ts';
import type { CachedResponse } from './http-cache.ts';
import {
  cachedResponseRowSchema,
  pipeRowSchema,
  publishedRowSchema,
  runRowSchema,
} from './schemas.ts';

/** The body a publish block last served, with the run that made it. */
export interface Published {
  slug: Slug;
  pipeId: PipeId;
  contentType: string;
  body: string;
  runId: RunId;
  updatedAt: string;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS pipes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    blocks TEXT NOT NULL,
    edges TEXT NOT NULL,
    triggers TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    pipe_id TEXT NOT NULL,
    cause TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    error TEXT,
    pipe_fingerprint TEXT,
    blocks TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS runs_by_pipe ON runs (pipe_id, started_at);
  CREATE TABLE IF NOT EXISTS published (
    slug TEXT PRIMARY KEY,
    pipe_id TEXT NOT NULL,
    content_type TEXT NOT NULL,
    body TEXT NOT NULL,
    run_id TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS http_cache (
    url TEXT PRIMARY KEY,
    final_url TEXT NOT NULL,
    etag TEXT,
    last_modified TEXT,
    content_type TEXT,
    body TEXT NOT NULL,
    stored_at TEXT NOT NULL
  );
`;

/** Pipes, runs, published bodies and cached pages in SQLite. Every row is parsed on the way out. */
export class Store {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(SCHEMA);
    this.#addMissingColumns();
  }

  close(): void {
    this.#db.close();
  }

  listPipes(): Pipe[] {
    return this.#db
      .prepare('SELECT * FROM pipes ORDER BY name')
      .all()
      .map((row) => pipeRowSchema.parse(row));
  }

  getPipe(id: PipeId): Pipe {
    const row = this.#db.prepare('SELECT * FROM pipes WHERE id = ?').get(id);
    if (row === undefined) throw new NotFoundError(`No pipe with id ${id}`);
    return pipeRowSchema.parse(row);
  }

  findPipeBySlug(slug: Slug): Pipe | undefined {
    return this.listPipes().find((pipe) => publishSlugs(pipe).includes(slug));
  }

  createPipe(draft: PipeDraft): Pipe {
    const pipe = { id: crypto.randomUUID(), ...draft };
    this.#assertSlugsFree(pipe);
    this.#db
      .prepare('INSERT INTO pipes (id, name, blocks, edges, triggers) VALUES (?, ?, ?, ?, ?)')
      .run(pipe.id, pipe.name, ...pipeJson(pipe));
    return pipe;
  }

  updatePipe(pipe: Pipe): Pipe {
    this.getPipe(pipe.id);
    this.#assertSlugsFree(pipe);
    this.#db
      .prepare('UPDATE pipes SET name = ?, blocks = ?, edges = ?, triggers = ? WHERE id = ?')
      .run(pipe.name, ...pipeJson(pipe), pipe.id);
    this.#unpublishRemovedSlugs(pipe);
    return pipe;
  }

  deletePipe(id: PipeId): void {
    this.getPipe(id);
    this.#db.prepare('DELETE FROM published WHERE pipe_id = ?').run(id);
    this.#db.prepare('DELETE FROM runs WHERE pipe_id = ?').run(id);
    this.#db.prepare('DELETE FROM pipes WHERE id = ?').run(id);
  }

  saveRun(run: Run): void {
    this.#db
      .prepare(
        `INSERT INTO runs (id, pipe_id, cause, status, started_at, finished_at, error,
           pipe_fingerprint, blocks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET status = excluded.status, started_at = excluded.started_at,
           finished_at = excluded.finished_at, error = excluded.error, blocks = excluded.blocks`,
      )
      .run(
        run.id,
        run.pipeId,
        run.cause,
        run.status,
        run.startedAt ?? null,
        run.finishedAt ?? null,
        run.error ?? null,
        run.pipeFingerprint ?? null,
        JSON.stringify(run.blocks),
      );
  }

  /** The pipe's runs, newest first. */
  listRuns(pipeId: PipeId, limit: number): Run[] {
    return this.#db
      .prepare('SELECT * FROM runs WHERE pipe_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?')
      .all(pipeId, limit)
      .map((row) => runRowSchema.parse(row));
  }

  /** The pipe's newest succeeded run made from a pipe with this fingerprint. */
  findLastSucceededRun(pipeId: PipeId, pipeFingerprint: Fingerprint): Run | undefined {
    const row = this.#db
      .prepare(
        `SELECT * FROM runs WHERE pipe_id = ? AND pipe_fingerprint = ? AND status = 'succeeded'
         ORDER BY finished_at DESC, rowid DESC LIMIT 1`,
      )
      .get(pipeId, pipeFingerprint);
    return row === undefined ? undefined : runRowSchema.parse(row);
  }

  /** When the pipe's newest finished run finished, whether it succeeded or not. */
  findLastFinishedAt(pipeId: PipeId): string | undefined {
    const row = this.#db
      .prepare('SELECT MAX(finished_at) AS finished_at FROM runs WHERE pipe_id = ?')
      .get(pipeId) as { finished_at: string | null };
    return row.finished_at ?? undefined;
  }

  publish(published: Published): void {
    this.#db
      .prepare(
        `INSERT INTO published (slug, pipe_id, content_type, body, run_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (slug) DO UPDATE SET pipe_id = excluded.pipe_id, content_type = excluded.content_type,
           body = excluded.body, run_id = excluded.run_id, updated_at = excluded.updated_at`,
      )
      .run(
        published.slug,
        published.pipeId,
        published.contentType,
        published.body,
        published.runId,
        published.updatedAt,
      );
  }

  findPublished(slug: Slug): Published | undefined {
    const row = this.#db.prepare('SELECT * FROM published WHERE slug = ?').get(slug);
    return row === undefined ? undefined : publishedRowSchema.parse(row);
  }

  findCachedResponse(url: string): CachedResponse | undefined {
    const row = this.#db.prepare('SELECT * FROM http_cache WHERE url = ?').get(url);
    return row === undefined ? undefined : cachedResponseRowSchema.parse(row);
  }

  cacheResponse(cached: CachedResponse): void {
    this.#db
      .prepare(
        `INSERT INTO http_cache (url, final_url, etag, last_modified, content_type, body, stored_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (url) DO UPDATE SET final_url = excluded.final_url, etag = excluded.etag,
           last_modified = excluded.last_modified, content_type = excluded.content_type,
           body = excluded.body, stored_at = excluded.stored_at`,
      )
      .run(
        cached.url,
        cached.finalUrl,
        cached.etag ?? null,
        cached.lastModified ?? null,
        cached.contentType ?? null,
        cached.body,
        cached.storedAt,
      );
  }

  /** Brings a database made by an older TubeWomp up to the current columns. */
  #addMissingColumns(): void {
    const columns = this.#db.prepare('PRAGMA table_info(runs)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'pipe_fingerprint')) {
      this.#db.exec('ALTER TABLE runs ADD COLUMN pipe_fingerprint TEXT');
    }
  }

  #assertSlugsFree(pipe: Pipe): void {
    for (const slug of publishSlugs(pipe)) {
      const owner = this.findPipeBySlug(slug);
      if (owner !== undefined && owner.id !== pipe.id) {
        throw new ConflictError(`Slug "${slug}" is already published by pipe "${owner.name}"`);
      }
    }
  }

  #unpublishRemovedSlugs(pipe: Pipe): void {
    const kept = new Set(publishSlugs(pipe));
    const rows = this.#db.prepare('SELECT slug FROM published WHERE pipe_id = ?').all(pipe.id);
    for (const { slug } of rows as { slug: string }[]) {
      if (!kept.has(slug)) this.#db.prepare('DELETE FROM published WHERE slug = ?').run(slug);
    }
  }
}

function pipeJson(pipe: Pipe): [string, string, string] {
  return [JSON.stringify(pipe.blocks), JSON.stringify(pipe.edges), JSON.stringify(pipe.triggers)];
}
