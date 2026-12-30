import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Subscription, Url } from '@wompland/domain';
import type { Fingerprint } from '../core/fingerprint.ts';
import type { Pipe, PipeDraft, PipeId, Slug } from '../core/pipe.ts';
import { publishSlugs } from '../core/pipe.ts';
import { publishedPath } from '../core/published-path.ts';
import type { Run, RunId } from '../core/run.ts';
import { ConflictError, NotFoundError } from './errors.ts';
import type { CachedResponse } from './http-cache.ts';
import {
  cachedResponseRowSchema,
  discoveredFeedRowSchema,
  pipeRowSchema,
  publishedRowSchema,
  runRowSchema,
} from './schemas.ts';

/** Who a pipe belongs to: the AuthWomp account id (`sub`) of the person who made it. */
export type OwnerId = string & { readonly __brand: 'OwnerId' };

export function ownerId(sub: string): OwnerId {
  return sub as OwnerId;
}

/** The one owner when TubeWomp runs open, without sign-in, and of pipes made before owners existed. */
export const LOCAL_OWNER = ownerId('local');

/** The body a publish block last served, with the run that made it. */
export interface Published {
  slug: Slug;
  pipeId: PipeId;
  contentType: string;
  body: string;
  runId: RunId;
  updatedAt: string;
}

const PUBLISHED_TABLE = `
  CREATE TABLE IF NOT EXISTS published (
    pipe_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    content_type TEXT NOT NULL,
    body TEXT NOT NULL,
    run_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (pipe_id, slug)
  );
`;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS pipes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    blocks TEXT NOT NULL,
    edges TEXT NOT NULL,
    triggers TEXT NOT NULL,
    owner TEXT NOT NULL DEFAULT 'local'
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
    block_definitions TEXT,
    blocks TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS runs_by_pipe ON runs (pipe_id, started_at);
  ${PUBLISHED_TABLE}
  CREATE TABLE IF NOT EXISTS http_cache (
    url TEXT PRIMARY KEY,
    final_url TEXT NOT NULL,
    etag TEXT,
    last_modified TEXT,
    content_type TEXT,
    body TEXT NOT NULL,
    stored_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE TABLE IF NOT EXISTS usernames (
    username TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    confirmed_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS usernames_by_owner ON usernames (owner, confirmed_at);
  CREATE TABLE IF NOT EXISTS discovered_feeds (
    site_url TEXT PRIMARY KEY,
    subscription TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS broken_feeds (feed_url TEXT PRIMARY KEY);
`;

const DAY_MS = 24 * 60 * 60_000;
/** How long to keep a cached page that no pipe asks for. */
const UNUSED_PAGE_MS = 30 * DAY_MS;
/**
 * How many days to remember a site's feed, or that it has none. Each site gets
 * a random time in the range, so sites looked up in one run do not all expire
 * together and make a later run look them all up again.
 */
const FEED_FOUND_DAYS = { min: 5, max: 9 };
const NO_FEED_DAYS = { min: 1, max: 3 };

/** Pipes, runs, published bodies, cached pages and discovered feeds in SQLite. Every row is parsed on the way out. */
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

  /** Every pipe, whoever owns it, for the schedules TubeWomp runs on its own. */
  listAllPipes(): Pipe[] {
    return this.#db
      .prepare('SELECT * FROM pipes ORDER BY name')
      .all()
      .map((row) => pipeRowSchema.parse(row));
  }

  listPipes(owner: OwnerId): Pipe[] {
    return this.#db
      .prepare('SELECT * FROM pipes WHERE owner = ? ORDER BY name')
      .all(owner)
      .map((row) => pipeRowSchema.parse(row));
  }

  /** The pipe, whoever owns it. */
  getPipe(id: PipeId): Pipe {
    const pipe = this.findPipe(id);
    if (pipe === undefined) throw new NotFoundError(`No pipe with id ${id}`);
    return pipe;
  }

  findPipe(id: PipeId): Pipe | undefined {
    const row = this.#db.prepare('SELECT * FROM pipes WHERE id = ?').get(id);
    return row === undefined ? undefined : pipeRowSchema.parse(row);
  }

  /** The pipe, if `owner` owns it. Someone else's pipe is not found, so its id reveals nothing. */
  getOwnedPipe(owner: OwnerId, id: PipeId): Pipe {
    const row = this.#db.prepare('SELECT * FROM pipes WHERE id = ? AND owner = ?').get(id, owner);
    if (row === undefined) throw new NotFoundError(`No pipe with id ${id}`);
    return pipeRowSchema.parse(row);
  }

  /** Where a pipe's output is served, under its owner's current public name. */
  publishedPathOf(id: PipeId, slug: Slug): string {
    const row = this.#db.prepare('SELECT owner FROM pipes WHERE id = ?').get(id);
    if (row === undefined) throw new NotFoundError(`No pipe with id ${id}`);
    return publishedPath(this.publicNameOf(ownerId(z.string().parse(row['owner']))), slug);
  }

  /** The owner's pipe that publishes `slug`. */
  findPipeBySlug(owner: OwnerId, slug: Slug): Pipe | undefined {
    return this.listPipes(owner).find((pipe) => publishSlugs(pipe).includes(slug));
  }

  /**
   * Remembers that AuthWomp confirmed `owner` as the holder of `username` at
   * `confirmedAt`, in seconds. Older names stay, so their URLs can redirect,
   * until someone else is confirmed later as the holder. An older sign-in that
   * still carries a name its holder gave up changes nothing.
   */
  recordUsername(owner: OwnerId, username: string, confirmedAt: number): void {
    this.#db
      .prepare(
        `INSERT INTO usernames (username, owner, confirmed_at) VALUES (?, ?, ?)
         ON CONFLICT (username) DO UPDATE SET owner = excluded.owner,
           confirmed_at = excluded.confirmed_at
         WHERE excluded.confirmed_at > confirmed_at`,
      )
      .run(username, owner, confirmedAt);
  }

  /** What stands for the owner in published URLs: their newest username, or else their id. */
  publicNameOf(owner: OwnerId): string {
    const row = this.#db
      .prepare(
        'SELECT username FROM usernames WHERE owner = ? ORDER BY confirmed_at DESC, rowid DESC LIMIT 1',
      )
      .get(owner);
    return row === undefined ? owner : z.string().parse(row['username']);
  }

  /** Whom a published URL means: the holder of this username, now or before, or the owner with this id. */
  ownerNamed(name: string): OwnerId {
    const row = this.#db
      .prepare('SELECT owner FROM usernames WHERE username = ?')
      .get(name.toLowerCase());
    return ownerId(row === undefined ? name : z.string().parse(row['owner']));
  }

  createPipe(owner: OwnerId, draft: PipeDraft): Pipe {
    const pipe = { id: crypto.randomUUID(), ...draft };
    this.#assertSlugsFree(owner, pipe);
    this.#db
      .prepare(
        'INSERT INTO pipes (id, name, blocks, edges, triggers, owner) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(pipe.id, pipe.name, ...pipeJson(pipe), owner);
    return pipe;
  }

  updatePipe(owner: OwnerId, pipe: Pipe): Pipe {
    this.getOwnedPipe(owner, pipe.id);
    this.#assertSlugsFree(owner, pipe);
    this.#db
      .prepare('UPDATE pipes SET name = ?, blocks = ?, edges = ?, triggers = ? WHERE id = ?')
      .run(pipe.name, ...pipeJson(pipe), pipe.id);
    this.#unpublishRemovedSlugs(pipe);
    return pipe;
  }

  deletePipe(owner: OwnerId, id: PipeId): void {
    this.getOwnedPipe(owner, id);
    this.#db.prepare('DELETE FROM published WHERE pipe_id = ?').run(id);
    this.#db.prepare('DELETE FROM runs WHERE pipe_id = ?').run(id);
    this.#db.prepare('DELETE FROM pipes WHERE id = ?').run(id);
  }

  saveRun(run: Run): void {
    this.#db
      .prepare(
        `INSERT INTO runs (id, pipe_id, cause, status, started_at, finished_at, error,
           pipe_fingerprint, block_definitions, blocks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        run.blockDefinitions === undefined ? null : JSON.stringify(run.blockDefinitions),
        JSON.stringify(run.blocks),
      );
  }

  /** Ends the runs that a restart cut off. Call it at startup, before anything runs. */
  failInterruptedRuns(): void {
    this.#db
      .prepare(
        `UPDATE runs SET status = 'failed', error = 'TubeWomp restarted during the run'
         WHERE status IN ('queued', 'running')`,
      )
      .run();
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

  /** The pipe's newest succeeded run that halted no block, so every block has its outputs. */
  findLastCompleteRun(pipeId: PipeId): Run | undefined {
    const row = this.#db
      .prepare(
        `SELECT * FROM runs WHERE pipe_id = ? AND status = 'succeeded'
         AND NOT EXISTS (SELECT 1 FROM json_each(runs.blocks) AS block
           WHERE json_extract(block.value, '$.status') = 'halted')
         ORDER BY started_at DESC, rowid DESC LIMIT 1`,
      )
      .get(pipeId);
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
         ON CONFLICT (pipe_id, slug) DO UPDATE SET content_type = excluded.content_type,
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

  findPublished(pipeId: PipeId, slug: Slug): Published | undefined {
    const row = this.#db
      .prepare('SELECT * FROM published WHERE pipe_id = ? AND slug = ?')
      .get(pipeId, slug);
    return row === undefined ? undefined : publishedRowSchema.parse(row);
  }

  /** The bodies of one content type that the owner's pipes have published, by slug. */
  listPublished(owner: OwnerId, contentType: string): Published[] {
    return this.#db
      .prepare(
        `SELECT published.* FROM published JOIN pipes ON pipes.id = published.pipe_id
         WHERE pipes.owner = ? AND published.content_type = ? ORDER BY slug`,
      )
      .all(owner, contentType)
      .map((row) => publishedRowSchema.parse(row));
  }

  /** Every published body of one content type, whoever owns it. */
  listPublishedBodies(contentType: string): string[] {
    return this.#db
      .prepare('SELECT body FROM published WHERE content_type = ?')
      .all(contentType)
      .map((row) => z.string().parse(row['body']));
  }

  /** Finds the cached page and marks it used, so `deleteStale` keeps it. */
  reuseCachedResponse(url: string): CachedResponse | undefined {
    const row = this.#db
      .prepare('UPDATE http_cache SET used_at = ? WHERE url = ? RETURNING *')
      .get(new Date().toISOString(), url);
    return row === undefined ? undefined : cachedResponseRowSchema.parse(row);
  }

  cacheResponse(cached: CachedResponse): void {
    this.#db
      .prepare(
        `INSERT INTO http_cache (url, final_url, etag, last_modified, content_type, body, stored_at,
           used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (url) DO UPDATE SET final_url = excluded.final_url, etag = excluded.etag,
           last_modified = excluded.last_modified, content_type = excluded.content_type,
           body = excluded.body, stored_at = excluded.stored_at, used_at = excluded.used_at`,
      )
      .run(
        cached.url,
        cached.finalUrl,
        cached.etag ?? null,
        cached.lastModified ?? null,
        cached.contentType ?? null,
        cached.body,
        cached.storedAt,
        cached.storedAt,
      );
  }

  /** The feed found at a site, `none` when it has none, or undefined when that is unknown or old. */
  findDiscoveredFeed(site: Url, now: Date): Subscription | 'none' | undefined {
    const row = this.#db
      .prepare('SELECT subscription FROM discovered_feeds WHERE site_url = ? AND expires_at > ?')
      .get(site, now.toISOString());
    return row === undefined
      ? undefined
      : (discoveredFeedRowSchema.parse(row).subscription ?? 'none');
  }

  /** Remembers what was found at a site. A feed found was read, so it is not broken any more. */
  saveDiscoveredFeed(site: Url, answer: Subscription | 'none', now: Date): void {
    const { min, max } = answer === 'none' ? NO_FEED_DAYS : FEED_FOUND_DAYS;
    const lifetime = (min + Math.random() * (max - min)) * DAY_MS;
    this.#db
      .prepare(
        `INSERT INTO discovered_feeds (site_url, subscription, expires_at) VALUES (?, ?, ?)
         ON CONFLICT (site_url) DO UPDATE SET subscription = excluded.subscription,
           expires_at = excluded.expires_at`,
      )
      .run(
        site,
        JSON.stringify(answer === 'none' ? null : answer),
        new Date(now.getTime() + lifetime).toISOString(),
      );
    if (answer !== 'none') {
      this.#db.prepare('DELETE FROM broken_feeds WHERE feed_url = ?').run(answer.feedUrl);
    }
  }

  /**
   * Forgets which sites these feeds were found at, so they are looked up again. The report
   * is kept, because RiverWomp says nothing more of a feed once it has left every list.
   */
  reportBrokenFeeds(feedUrls: Url[]): void {
    const reported = JSON.stringify(feedUrls);
    this.#db
      .prepare('INSERT OR IGNORE INTO broken_feeds (feed_url) SELECT value FROM json_each(?)')
      .run(reported);
    this.#db
      .prepare(
        `DELETE FROM discovered_feeds
         WHERE json_extract(subscription, '$.feedUrl') IN (SELECT value FROM json_each(?))`,
      )
      .run(reported);
  }

  isReportedBroken(feedUrl: Url): boolean {
    const row = this.#db.prepare('SELECT 1 FROM broken_feeds WHERE feed_url = ?').get(feedUrl);
    return row !== undefined;
  }

  /** Deletes cached pages no pipe has asked for lately, and discovered feeds too old to use. */
  deleteStale(now: Date): void {
    this.#db
      .prepare('DELETE FROM http_cache WHERE COALESCE(used_at, stored_at) < ?')
      .run(new Date(now.getTime() - UNUSED_PAGE_MS).toISOString());
    this.#db.prepare('DELETE FROM discovered_feeds WHERE expires_at <= ?').run(now.toISOString());
  }

  /** Brings a database made by an older TubeWomp up to the current columns. */
  #addMissingColumns(): void {
    this.#addMissingColumn('runs', 'pipe_fingerprint', 'TEXT');
    this.#addMissingColumn('runs', 'block_definitions', 'TEXT');
    this.#addMissingColumn('http_cache', 'used_at', 'TEXT');
    this.#addMissingColumn('pipes', 'owner', "TEXT NOT NULL DEFAULT 'local'");
    this.#keyPublishedByPipe();
  }

  /** Slugs were once unique across every pipe; now each pipe's slugs are its own. */
  #keyPublishedByPipe(): void {
    const key = this.#db
      .prepare("SELECT name FROM pragma_table_info('published') WHERE pk > 0")
      .all() as { name: string }[];
    if (key.length !== 1) return;
    this.#db.exec(`
      ALTER TABLE published RENAME TO published_by_slug;
      ${PUBLISHED_TABLE}
      INSERT INTO published (pipe_id, slug, content_type, body, run_id, updated_at)
        SELECT pipe_id, slug, content_type, body, run_id, updated_at FROM published_by_slug;
      DROP TABLE published_by_slug;
    `);
  }

  #addMissingColumn(table: string, column: string, definition: string): void {
    const columns = this.#db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some(({ name }) => name === column)) {
      this.#db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  /** Each owner's slugs are their own namespace, since published URLs carry the owner. */
  #assertSlugsFree(owner: OwnerId, pipe: Pipe): void {
    for (const slug of publishSlugs(pipe)) {
      const holder = this.findPipeBySlug(owner, slug);
      if (holder !== undefined && holder.id !== pipe.id) {
        throw new ConflictError(`Slug "${slug}" is already published by pipe "${holder.name}"`);
      }
    }
  }

  #unpublishRemovedSlugs(pipe: Pipe): void {
    const kept = new Set(publishSlugs(pipe));
    const rows = this.#db.prepare('SELECT slug FROM published WHERE pipe_id = ?').all(pipe.id);
    for (const { slug } of rows as { slug: string }[]) {
      if (!kept.has(slug)) {
        this.#db.prepare('DELETE FROM published WHERE pipe_id = ? AND slug = ?').run(pipe.id, slug);
      }
    }
  }
}

function pipeJson(pipe: Pipe): [string, string, string] {
  return [JSON.stringify(pipe.blocks), JSON.stringify(pipe.edges), JSON.stringify(pipe.triggers)];
}
