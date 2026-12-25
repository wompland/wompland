import { createReadStream } from 'node:fs';
import { posix } from 'node:path';
import { Readable } from 'node:stream';

import type { ReleaseFile, ReleaseFiles } from '../releases.ts';

const TYPES: Record<string, string> = {
  '.atom': 'application/atom+xml; charset=utf-8',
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
/** What a folder's own address answers with: its page, or else its feed. The first one there wins. */
const FOLDER_INDEXES = [
  { name: 'index.html', type: 'text/html; charset=utf-8' },
  { name: 'index.xml', type: 'application/rss+xml; charset=utf-8' },
  { name: 'index.atom', type: 'application/atom+xml; charset=utf-8' },
  { name: 'index.json', type: 'application/feed+json; charset=utf-8' },
];

/** Answers a visitor of a site with a file of its live release. */
export function serveSite(request: Request, files: ReleaseFiles): Response {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed.\n', { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  const { pathname, search } = new URL(request.url);
  const path = decodePath(pathname);
  if (path === undefined) return notFound(request, files);
  if (path === '' || path.endsWith('/')) {
    const index = indexOf(path, files);
    return index === undefined ? notFound(request, files) : answer(request, index.type, index.file);
  }
  const file = files.get(path);
  if (file !== undefined) return answer(request, typeOf(path), file);
  if (indexOf(`${path}/`, files) !== undefined) {
    // Only the last part, so that a path that starts with two slashes cannot lead to another site.
    const location = `${posix.basename(pathname)}/${search}`;
    return new Response(null, { status: 301, headers: { location: `./${location}` } });
  }
  return notFound(request, files);
}

function indexOf(folder: string, files: ReleaseFiles) {
  for (const { name, type } of FOLDER_INDEXES) {
    const file = files.get(folder + name);
    if (file !== undefined) return { file, type };
  }
  return undefined;
}

function typeOf(name: string): string {
  return TYPES[posix.extname(name).toLowerCase()] ?? 'application/octet-stream';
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
  return answer(request, typeOf('404.html'), page, 404);
}

function answer(request: Request, type: string, file: ReleaseFile, status = 200): Response {
  const headers = {
    // Browsers ask each time, and get the whole file only when it changed.
    'cache-control': 'public, max-age=0, must-revalidate',
    etag: file.etag,
    'x-content-type-options': 'nosniff',
  };
  if (status === 200 && matches(request.headers.get('if-none-match'), file.etag)) {
    return new Response(null, { status: 304, headers });
  }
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
