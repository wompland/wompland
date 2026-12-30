import { serveStatic } from '@hono/node-server/serve-static';
import { log, requestSpans } from '@wompland/telemetry';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { messagePage } from '../ui/layout.ts';
import { accountRoutes } from './account.ts';
import { adminRoutes } from './admin.ts';
import type { AgentDocuments } from './agent-documents.ts';
import type { ClientDocuments } from './client-documents.ts';
import { endSessionRoutes } from './end-session.ts';
import { AccountBlockedError, NotFoundError } from './errors.ts';
import type { SigningKeys } from './keys.ts';
import { loginRoutes } from './login.ts';
import type { Mailer } from './mail/mailer.ts';
import type { AuthMetrics } from './metrics.ts';
import { Passkeys } from './passkeys.ts';
import { oidcRoutes } from './oidc.ts';
import type { OAuthProvider } from './providers/provider.ts';
import { Sessions } from './session.ts';
import type { Store } from './store/store.ts';

/** Far more than any form or request to AuthWomp needs. Anyone may send one without signing in. */
const MAX_BODY_BYTES = 1024 * 1024;

export interface AppDeps {
  /** Public base URL with no trailing slash. */
  issuer: string;
  store: Store;
  signingKeys: SigningKeys;
  clientDocuments: ClientDocuments;
  agentDocuments: AgentDocuments;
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
  app.use(requestSpans());
  app.use(
    secureHeaders({
      xFrameOptions: 'DENY',
      // Not no-referrer: browsers then send `Origin: null` on form posts, which the CSRF check refuses.
      referrerPolicy: 'same-origin',
      // Other womps show AuthWomp's mark in their app menus.
      crossOriginResourcePolicy: 'same-site',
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
  app.use(bodyLimit({ maxSize: MAX_BODY_BYTES }));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof z.ZodError) {
      return c.html(messagePage({ title: 'Bad request', message: z.prettifyError(error) }), 400);
    }
    if (error instanceof AccountBlockedError) {
      const next = { href: '/login', label: 'Back to sign-in' };
      return c.html(messagePage({ title: 'Sign-in failed', message: error.message, next }), 403);
    }
    if (error instanceof NotFoundError) {
      return c.html(messagePage({ title: 'Not found', message: error.message }), 404);
    }
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.html(
      messagePage({ title: 'Something went wrong', message: 'Please try again in a moment.' }),
      500,
    );
  });
  app.get('/', (c) => c.redirect('/account'));
  app.route('/', oidcRoutes(deps, sessions));
  app.route('/', endSessionRoutes(deps, sessions));
  app.route('/', loginRoutes(deps, sessions, passkeys));
  app.route('/account', accountRoutes(deps, sessions, passkeys));
  app.route('/admin', adminRoutes(deps, sessions));
  if (deps.assetsDir !== undefined) app.use('*', serveStatic({ root: deps.assetsDir }));
  return app;
}
