import { createReadStream } from 'node:fs';
import { posix } from 'node:path';
import { Readable } from 'node:stream';

import type { ReleaseFile, ReleaseFiles } from '../releases.ts';

const TYPES: Record<string, string> = {
  '.avif': 'image/avif',
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.htm': 'text/html; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.opml': 'text/x-opml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.rss': 'application/rss+xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
};
const INDEX = 'index.html';

/** Answers a visitor of a site with a file of its live release. */
export function serveSite(request: Request, files: ReleaseFiles): Response {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed.\n', { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  const { pathname, search } = new URL(request.url);
  const path = decodePath(pathname);
  if (path === undefined) return notFound(request, files);
  const name = path === '' || path.endsWith('/') ? path + INDEX : path;
  const file = files.get(name);
  if (file !== undefined) return answer(request, name, file);
  if (!path.endsWith('/') && files.has(`${path}/${INDEX}`)) {
    // Only the last part, so that a path that starts with two slashes cannot lead to another site.
    const location = `${posix.basename(pathname)}/${search}`;
    return new Response(null, { status: 301, headers: { location: `./${location}` } });
  }
  return notFound(request, files);
}

function decodePath(pathname: string): string | undefined {
  try {
    return decodeURIComponent(pathname.slice(1));
  } catch {
    return undefined;
  }
}

function notFound(request: Request, files: ReleaseFiles): Response {
  const page = files.get('404.html');
  if (page === undefined) return new Response('Not found.\n', { status: 404 });
  return answer(request, '404.html', page, 404);
}

function answer(request: Request, name: string, file: ReleaseFile, status = 200): Response {
  const headers = {
    // Browsers ask each time, and get the whole file only when it changed.
    'cache-control': 'public, max-age=0, must-revalidate',
    etag: file.etag,
    'x-content-type-options': 'nosniff',
  };
  if (status === 200 && matches(request.headers.get('if-none-match'), file.etag)) {
    return new Response(null, { status: 304, headers });
  }
  const type = TYPES[posix.extname(name).toLowerCase()] ?? 'application/octet-stream';
  const body = request.method === 'HEAD' ? null : streamOf(file);
  return new Response(body, {
    status,
    headers: { ...headers, 'content-type': type, 'content-length': String(file.size) },
  });
}

/** Caddy adds the way it packed a file to the tag, such as `"abc-gzip"`, or makes it a weak one. */
function matches(header: string | null, etag: string): boolean {
  const tag = etag.slice(1, -1);
  return (header ?? '').split(',').some((text) => {
    const [, sent = ''] = /^\s*(?:W\/)?"([^"]*)"\s*$/.exec(text) ?? [];
    return sent === tag || sent === `${tag}-gzip` || sent === `${tag}-zstd`;
  });
}

function streamOf({ location }: ReleaseFile): ReadableStream {
  return Readable.toWeb(createReadStream(location)) as ReadableStream;
}
