import { serveStatic } from '@hono/node-server/serve-static';
import { httpInstrumentationMiddleware } from '@hono/otel';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { matchedRoutes } from 'hono/route';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { messagePage } from '../ui/layout.ts';
import { accountRoutes } from './account.ts';
import { adminRoutes } from './admin.ts';
import { NotFoundError } from './errors.ts';
import type { SigningKey } from './keys.ts';
import { loginRoutes } from './login.ts';
import type { Mailer } from './mail/mailer.ts';
import type { AuthMetrics } from './metrics.ts';
import { Passkeys } from './passkeys.ts';
import { oidcRoutes } from './oidc.ts';
import type { OAuthProvider } from './providers/provider.ts';
import { Sessions } from './session.ts';
import type { Store } from './store.ts';

export interface AppDeps {
  /** Public base URL with no trailing slash. */
  issuer: string;
  store: Store;
  signingKey: SigningKey;
  /** Milliseconds since the epoch; the same clock the store uses. */
  now: () => number;
  /** The address a request came from, for limits on email links. */
  clientIp: (c: Context) => string;
  /** The upstream sign-in services that are configured. */
  providers: OAuthProvider[];
  /** Sends email links; they are off when this is undefined. */
  mailer: Mailer | undefined;
  metrics: AuthMetrics;
  /** The built client assets and brand files, served at /. */
  assetsDir?: string | undefined;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const sessions = new Sessions(deps.store, deps.issuer.startsWith('https:'));
  const passkeys = new Passkeys(deps.store, deps.issuer);
  app.use(
    httpInstrumentationMiddleware({
      getRoute: handlerRoute,
      spanNameFactory: (c) => `${c.req.method} ${handlerRoute(c)}`,
      // Query strings carry email-link tokens and authorization codes, so spans keep only the path.
      getUrlFull: (c) => withoutQuery(c.req.url),
    }),
  );
  app.use(
    secureHeaders({
      xFrameOptions: 'DENY',
      // Not no-referrer: browsers then send `Origin: null` on form posts, which the CSRF check refuses.
      referrerPolicy: 'same-origin',
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        // Vite inlines small fonts and icons as data: URLs; profile pictures come from GitHub and Gravatar.
        fontSrc: ["'self'", 'data:'],
        imgSrc: ["'self'", 'https:', 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        // No form-action: sign-in forms redirect on to GitHub, WordPress.com and client apps.
      },
    }),
  );
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof z.ZodError) {
      return c.html(messagePage({ title: 'Bad request', message: z.prettifyError(error) }), 400);
    }
    if (error instanceof NotFoundError) {
      return c.html(messagePage({ title: 'Not found', message: error.message }), 404);
    }
    console.error(error);
    return c.html(
      messagePage({ title: 'Something went wrong', message: 'Please try again in a moment.' }),
      500,
    );
  });
  app.get('/', (c) => c.redirect('/account'));
  app.route('/', oidcRoutes(deps, sessions));
  app.route('/', loginRoutes(deps, sessions, passkeys));
  app.route('/account', accountRoutes(deps, sessions, passkeys));
  app.route('/admin', adminRoutes(deps, sessions));
  if (deps.assetsDir !== undefined) app.use('*', serveStatic({ root: deps.assetsDir }));
  return app;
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
