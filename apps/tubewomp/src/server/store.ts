import { z } from 'zod';
import type { Subscription, Url } from '@wompland/domain';
import { Database } from '@wompland/sqlite';
import type { Fingerprint } from '../core/fingerprint.ts';
import type { Pipe, PipeDraft, PipeId, Slug } from '../core/pipe.ts';
import { publishSlugs } from '../core/pipe.ts';
import { publishedPath } from '../core/published-path.ts';
import type { Run, RunId } from '../core/run.ts';
import { ConflictError, NotFoundError } from './errors.ts';
import type { CachedResponse } from './http-cache.ts';
import { MIGRATIONS } from './migrations.ts';
import {
  cachedResponseRowSchema,
  discoveredFeedRowSchema,
  pipeRowSchema,
  publishedRowSchema,
  runRowSchema,
} from './schemas.ts';
import { updateUnnumberedDatabase } from './unnumbered-database.ts';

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
  readonly #db: Database;

  constructor(path: string) {
    updateUnnumberedDatabase(path);
    this.#db = new Database(path, { migrations: MIGRATIONS });
  }

  close(): void {
    this.#db.close();
  }

  /** Every pipe, whoever owns it, for the schedules TubeWomp runs on its own. */
  listAllPipes(): Pipe[] {
    return this.#db.all('SELECT * FROM pipes ORDER BY name').map((row) => pipeRowSchema.parse(row));
  }

  listPipes(owner: OwnerId): Pipe[] {
    return this.#db
      .all('SELECT * FROM pipes WHERE owner = ? ORDER BY name', owner)
      .map((row) => pipeRowSchema.parse(row));
  }

  /** The pipe, whoever owns it. */
  getPipe(id: PipeId): Pipe {
    const pipe = this.findPipe(id);
    if (pipe === undefined) throw new NotFoundError(`No pipe with id ${id}`);
    return pipe;
  }

  findPipe(id: PipeId): Pipe | undefined {
    const row = this.#db.get('SELECT * FROM pipes WHERE id = ?', id);
    return row === undefined ? undefined : pipeRowSchema.parse(row);
  }

  /** The pipe, if `owner` owns it. Someone else's pipe is not found, so its id reveals nothing. */
  getOwnedPipe(owner: OwnerId, id: PipeId): Pipe {
    const row = this.#db.get('SELECT * FROM pipes WHERE id = ? AND owner = ?', id, owner);
    if (row === undefined) throw new NotFoundError(`No pipe with id ${id}`);
    return pipeRowSchema.parse(row);
  }

  /** Where a pipe's output is served, under its owner's current public name. */
  publishedPathOf(id: PipeId, slug: Slug): string {
    const row = this.#db.get('SELECT owner FROM pipes WHERE id = ?', id);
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
    this.#db.run(
      `INSERT INTO usernames (username, owner, confirmed_at) VALUES (?, ?, ?)
         ON CONFLICT (username) DO UPDATE SET owner = excluded.owner,
           confirmed_at = excluded.confirmed_at
         WHERE excluded.confirmed_at > confirmed_at`,
      username,
      owner,
      confirmedAt,
    );
  }

  /** What stands for the owner in published URLs: their newest username, or else their id. */
  publicNameOf(owner: OwnerId): string {
    const row = this.#db.get(
      'SELECT username FROM usernames WHERE owner = ? ORDER BY confirmed_at DESC, rowid DESC LIMIT 1',
      owner,
    );
    return row === undefined ? owner : z.string().parse(row['username']);
  }

  /** Whom a published URL means: the holder of this username, now or before, or the owner with this id. */
  ownerNamed(name: string): OwnerId {
    const row = this.#db.get('SELECT owner FROM usernames WHERE username = ?', name.toLowerCase());
    return ownerId(row === undefined ? name : z.string().parse(row['owner']));
  }

  createPipe(owner: OwnerId, draft: PipeDraft): Pipe {
    const pipe = { id: crypto.randomUUID(), ...draft };
    this.#assertSlugsFree(owner, pipe);
    this.#db.run(
      'INSERT INTO pipes (id, name, blocks, edges, triggers, owner) VALUES (?, ?, ?, ?, ?, ?)',
      pipe.id,
      pipe.name,
      ...pipeJson(pipe),
      owner,
    );
    return pipe;
  }

  updatePipe(owner: OwnerId, pipe: Pipe): Pipe {
    this.getOwnedPipe(owner, pipe.id);
    this.#assertSlugsFree(owner, pipe);
    this.#db.run(
      'UPDATE pipes SET name = ?, blocks = ?, edges = ?, triggers = ? WHERE id = ?',
      pipe.name,
      ...pipeJson(pipe),
      pipe.id,
    );
    this.#unpublishRemovedSlugs(pipe);
    return pipe;
  }

  deletePipe(owner: OwnerId, id: PipeId): void {
    this.getOwnedPipe(owner, id);
    this.#db.run('DELETE FROM published WHERE pipe_id = ?', id);
    this.#db.run('DELETE FROM runs WHERE pipe_id = ?', id);
    this.#db.run('DELETE FROM pipes WHERE id = ?', id);
  }

  saveRun(run: Run): void {
    this.#db.run(
      `INSERT INTO runs (id, pipe_id, cause, status, started_at, finished_at, error,
           pipe_fingerprint, block_definitions, blocks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET status = excluded.status, started_at = excluded.started_at,
           finished_at = excluded.finished_at, error = excluded.error, blocks = excluded.blocks`,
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
    this.#db.run(`UPDATE runs SET status = 'failed', error = 'TubeWomp restarted during the run'
         WHERE status IN ('queued', 'running')`);
  }

  /** The pipe's runs, newest first. */
  listRuns(pipeId: PipeId, limit: number): Run[] {
    return this.#db
      .all(
        'SELECT * FROM runs WHERE pipe_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?',
        pipeId,
        limit,
      )
      .map((row) => runRowSchema.parse(row));
  }

  /** The pipe's newest succeeded run made from a pipe with this fingerprint. */
  findLastSucceededRun(pipeId: PipeId, pipeFingerprint: Fingerprint): Run | undefined {
    const row = this.#db.get(
      `SELECT * FROM runs WHERE pipe_id = ? AND pipe_fingerprint = ? AND status = 'succeeded'
         ORDER BY finished_at DESC, rowid DESC LIMIT 1`,
      pipeId,
      pipeFingerprint,
    );
    return row === undefined ? undefined : runRowSchema.parse(row);
  }

  /** The pipe's newest succeeded run that halted no block, so every block has its outputs. */
  findLastCompleteRun(pipeId: PipeId): Run | undefined {
    const row = this.#db.get(
      `SELECT * FROM runs WHERE pipe_id = ? AND status = 'succeeded'
         AND NOT EXISTS (SELECT 1 FROM json_each(runs.blocks) AS block
           WHERE json_extract(block.value, '$.status') = 'halted')
         ORDER BY started_at DESC, rowid DESC LIMIT 1`,
      pipeId,
    );
    return row === undefined ? undefined : runRowSchema.parse(row);
  }

  /** When the pipe's newest finished run finished, whether it succeeded or not. */
  findLastFinishedAt(pipeId: PipeId): string | undefined {
    const row = this.#db.get(
      'SELECT MAX(finished_at) AS finished_at FROM runs WHERE pipe_id = ?',
      pipeId,
    ) as { finished_at: string | null };
    return row.finished_at ?? undefined;
  }

  publish(published: Published): void {
    this.#db.run(
      `INSERT INTO published (slug, pipe_id, content_type, body, run_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (pipe_id, slug) DO UPDATE SET content_type = excluded.content_type,
           body = excluded.body, run_id = excluded.run_id, updated_at = excluded.updated_at`,
      published.slug,
      published.pipeId,
      published.contentType,
      published.body,
      published.runId,
      published.updatedAt,
    );
  }

  findPublished(pipeId: PipeId, slug: Slug): Published | undefined {
    const row = this.#db.get(
      'SELECT * FROM published WHERE pipe_id = ? AND slug = ?',
      pipeId,
      slug,
    );
    return row === undefined ? undefined : publishedRowSchema.parse(row);
  }

  /** The bodies of one content type that the owner's pipes have published, by slug. */
  listPublished(owner: OwnerId, contentType: string): Published[] {
    return this.#db
      .all(
        `SELECT published.* FROM published JOIN pipes ON pipes.id = published.pipe_id
         WHERE pipes.owner = ? AND published.content_type = ? ORDER BY slug`,
        owner,
        contentType,
      )
      .map((row) => publishedRowSchema.parse(row));
  }

  /** Every published body of one content type, whoever owns it. */
  listPublishedBodies(contentType: string): string[] {
    return this.#db
      .all('SELECT body FROM published WHERE content_type = ?', contentType)
      .map((row) => z.string().parse(row['body']));
  }

  /** Finds the cached page and marks it used, so `deleteStale` keeps it. */
  reuseCachedResponse(url: string): CachedResponse | undefined {
    const row = this.#db.get(
      'UPDATE http_cache SET used_at = ? WHERE url = ? RETURNING *',
      new Date().toISOString(),
      url,
    );
    return row === undefined ? undefined : cachedResponseRowSchema.parse(row);
  }

  cacheResponse(cached: CachedResponse): void {
    this.#db.run(
      `INSERT INTO http_cache (url, final_url, etag, last_modified, content_type, body, stored_at,
           used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (url) DO UPDATE SET final_url = excluded.final_url, etag = excluded.etag,
           last_modified = excluded.last_modified, content_type = excluded.content_type,
           body = excluded.body, stored_at = excluded.stored_at, used_at = excluded.used_at`,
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
    const row = this.#db.get(
      'SELECT subscription FROM discovered_feeds WHERE site_url = ? AND expires_at > ?',
      site,
      now.toISOString(),
    );
    return row === undefined
      ? undefined
      : (discoveredFeedRowSchema.parse(row).subscription ?? 'none');
  }

  /** Remembers what was found at a site. A feed found was read, so it is not broken any more. */
  saveDiscoveredFeed(site: Url, answer: Subscription | 'none', now: Date): void {
    const { min, max } = answer === 'none' ? NO_FEED_DAYS : FEED_FOUND_DAYS;
    const lifetime = (min + Math.random() * (max - min)) * DAY_MS;
    this.#db.run(
      `INSERT INTO discovered_feeds (site_url, subscription, expires_at) VALUES (?, ?, ?)
         ON CONFLICT (site_url) DO UPDATE SET subscription = excluded.subscription,
           expires_at = excluded.expires_at`,
      site,
      JSON.stringify(answer === 'none' ? null : answer),
      new Date(now.getTime() + lifetime).toISOString(),
    );
    if (answer !== 'none') {
      this.#db.run('DELETE FROM broken_feeds WHERE feed_url = ?', answer.feedUrl);
    }
  }

  /**
   * Forgets which sites these feeds were found at, so they are looked up again. The report
   * is kept, because RiverWomp says nothing more of a feed once it has left every list.
   */
  reportBrokenFeeds(feedUrls: Url[]): void {
    const reported = JSON.stringify(feedUrls);
    this.#db.run(
      'INSERT OR IGNORE INTO broken_feeds (feed_url) SELECT value FROM json_each(?)',
      reported,
    );
    this.#db.run(
      `DELETE FROM discovered_feeds
         WHERE json_extract(subscription, '$.feedUrl') IN (SELECT value FROM json_each(?))`,
      reported,
    );
  }

  isReportedBroken(feedUrl: Url): boolean {
    const row = this.#db.get('SELECT 1 FROM broken_feeds WHERE feed_url = ?', feedUrl);
    return row !== undefined;
  }

  /** Deletes cached pages no pipe has asked for lately, and discovered feeds too old to use. */
  deleteStale(now: Date): void {
    this.#db.run(
      'DELETE FROM http_cache WHERE COALESCE(used_at, stored_at) < ?',
      new Date(now.getTime() - UNUSED_PAGE_MS).toISOString(),
    );
    this.#db.run('DELETE FROM discovered_feeds WHERE expires_at <= ?', now.toISOString());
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
    const rows = this.#db.all('SELECT slug FROM published WHERE pipe_id = ?', pipe.id);
    for (const { slug } of rows as { slug: string }[]) {
      if (!kept.has(slug)) {
        this.#db.run('DELETE FROM published WHERE pipe_id = ? AND slug = ?', pipe.id, slug);
      }
    }
  }
}

function pipeJson(pipe: Pipe): [string, string, string] {
  return [JSON.stringify(pipe.blocks), JSON.stringify(pipe.edges), JSON.stringify(pipe.triggers)];
}
