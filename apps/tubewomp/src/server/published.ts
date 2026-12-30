import { setTimeout as delay } from 'node:timers/promises';
import { Hono } from 'hono';
import { fingerprintOf } from '../core/fingerprint.ts';
import { formats } from '../core/formats/index.ts';
import type { Pipe } from '../core/pipe.ts';
import { publishedPath } from '../core/published-path.ts';
import type { AppOptions } from './app.ts';
import type { Published, Store } from './store.ts';

/** A run can take far longer than a reader waits, so after this long they get the last body. */
const MAX_WAIT_MS = 5 * 60_000;

/**
 * How long readers may remember a redirect. They could keep one forever, but
 * someone else may take the old username.
 */
const REDIRECT_MAX_AGE_SECONDS = 24 * 60 * 60;

/**
 * A published page may hold scripts from any site a pipe read. They run, but as if from an
 * origin of their own, so they cannot use the admin as the person who looks at the page.
 */
const PUBLISHED_POLICY =
  'sandbox allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox';

/**
 * Serves published bodies at /p/:owner/:slug and answers conditional requests. It is
 * also the request trigger dispatcher: a stale body is rerun before it is
 * served. `:owner` is a username. The owner's id and earlier usernames redirect
 * to it.
 */
export function publishedRoutes({
  store,
  runner,
  rssCloud,
}: Pick<AppOptions, 'store' | 'runner' | 'rssCloud'>): Hono {
  return new Hono().get('/:owner/:slug', async (c) => {
    c.header('content-security-policy', PUBLISHED_POLICY);
    c.header('x-content-type-options', 'nosniff');
    const { owner: name, slug } = c.req.param();
    const owner = store.ownerNamed(name);
    const pipe = store.findPipeBySlug(owner, slug);
    if (pipe === undefined) return c.text(`Nothing is published at ${slug}`, 404);
    const currentName = store.publicNameOf(owner);
    if (name !== currentName) {
      c.header('cache-control', `public, max-age=${REDIRECT_MAX_AGE_SECONDS}`);
      return c.redirect(publishedPath(currentName, slug), 301);
    }
    if (isStale(pipe, lastRunAt(store, pipe, slug), new Date())) {
      await Promise.race([
        runner.request(pipe.id, 'request'),
        delay(MAX_WAIT_MS, undefined, { ref: false }),
      ]);
    }
    const published = store.findPublished(pipe.id, slug);
    if (published === undefined) return c.text(`${slug} has not been published yet`, 404);
    if (rssCloud !== undefined && published.contentType === formats.opml.contentType) {
      c.header('link', rssCloud.linkHeader(publishedPath(name, slug)));
    }
    const validators = validatorsOf(published);
    const conditions = {
      ifNoneMatch: c.req.header('if-none-match'),
      ifModifiedSince: c.req.header('if-modified-since'),
    };
    if (isNotModified(conditions, published)) return c.body(null, 304, validators);
    return c.body(published.body, 200, { 'content-type': published.contentType, ...validators });
  });
}

/**
 * A halted run leaves the published body as it was, so freshness counts from
 * the pipe's last finished run. A slug that was never published counts as
 * never run, so the first request runs the pipe.
 */
function lastRunAt(store: Store, pipe: Pipe, slug: string): string | undefined {
  if (store.findPublished(pipe.id, slug) === undefined) return undefined;
  return store.findLastFinishedAt(pipe.id);
}

export function isStale(pipe: Pipe, lastRunAt: string | undefined, now: Date): boolean {
  const ageMs = lastRunAt === undefined ? Infinity : now.getTime() - Date.parse(lastRunAt);
  return pipe.triggers.some(
    (trigger) => trigger.type === 'request' && ageMs >= trigger.maxAgeSeconds * 1000,
  );
}

function etagOf(published: Published): string {
  return `"${fingerprintOf(published.body)}"`;
}

function validatorsOf(published: Published): Record<string, string> {
  return {
    etag: etagOf(published),
    'last-modified': new Date(published.updatedAt).toUTCString(),
  };
}

interface Conditions {
  ifNoneMatch: string | undefined;
  ifModifiedSince: string | undefined;
}

/** If-None-Match wins over If-Modified-Since, as RFC 9110 says. */
function isNotModified(conditions: Conditions, published: Published): boolean {
  if (conditions.ifNoneMatch !== undefined) {
    const etag = etagOf(published);
    return conditions.ifNoneMatch
      .split(',')
      .map((tag) => tag.trim().replace(/^W\//, ''))
      .some((tag) => tag === '*' || tag === etag);
  }
  if (conditions.ifModifiedSince === undefined) return false;
  const since = Date.parse(conditions.ifModifiedSince);
  // HTTP dates have whole seconds, so compare the body's time at that precision.
  const modified = Math.floor(Date.parse(published.updatedAt) / 1000) * 1000;
  return !Number.isNaN(since) && modified <= since;
}
