import { httpInstrumentationMiddleware } from '@hono/otel';
import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';

/**
 * Middleware that traces each request and records its duration, named after
 * the route that answered, such as `POST /login/email`. Spans keep only the
 * URL's path, because query strings can carry tokens and codes.
 * Register it before every route.
 */
export function requestSpans(): MiddlewareHandler {
  return httpInstrumentationMiddleware({
    getRoute: handlerRoute,
    spanNameFactory: (c) => `${c.req.method} ${handlerRoute(c)}`,
    getUrlFull: (c) => withoutQuery(c.req.url),
  });
}

function withoutQuery(url: string): string {
  const { origin, pathname } = new URL(url);
  return origin + pathname;
}

/**
 * The route of the handler that answered, not of a middleware such as this
 * one: matched routes run in order, and the first route handler answers.
 * Static files and missing pages have no handler and keep the catch-all's `/*`.
 */
function handlerRoute(c: Context): string {
  const routes = matchedRoutes(c);
  return (routes.find(({ method }) => method !== 'ALL') ?? routes.at(-1))?.path ?? '/*';
}
