import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { adminPage } from '../ui/admin.ts';
import { messagePage } from '../ui/layout.ts';
import { adminAgentRoutes } from './admin-agents.ts';
import { adminClientDocumentRoutes } from './admin-client-documents.ts';
import { adminClientRoutes } from './admin-clients.ts';
import { adminEmailTemplateRoutes } from './admin-email-templates.ts';
import type { AdminEnv } from './admin-form.ts';
import { adminGroupRoutes } from './admin-groups.ts';
import { adminKeyRoutes } from './admin-keys.ts';
import { adminPeopleRoutes } from './admin-people.ts';
import type { AppDeps } from './app.ts';
import type { Sessions } from './session.ts';

/** Apps, email templates, groups, people and signing keys, for admins only. */
export function adminRoutes(deps: AppDeps, sessions: Sessions): Hono<AdminEnv> {
  const { store } = deps;
  const routes = new Hono<AdminEnv>();
  routes.use(csrf({ origin: new URL(deps.issuer).origin }));
  routes.use(async (c, next) => {
    const session = sessions.current(c);
    if (session === undefined) {
      return c.redirect(`/login?return_to=${encodeURIComponent('/admin')}`);
    }
    if (!session.user.isAdmin) {
      return c.html(
        messagePage({
          title: 'Admins only',
          user: session.user,
          message: 'Ask an admin to give you admin rights.',
        }),
        403,
      );
    }
    c.set('session', session);
    await next();
  });

  routes.get('/', (c) =>
    c.html(
      adminPage({
        user: c.var.session.user,
        clients: store.clients.list(),
        documents: deps.clientDocuments.states(),
        templates: store.emailTemplates.list(),
        mailOn: deps.mailer !== undefined,
        users: store.accounts.list(),
        groups: store.groups.list(),
        groupIdsByUser: store.groups.idsByUser(),
        keys: deps.signingKeys.list(),
        showBlocked: c.req.query('people') === 'blocked',
      }),
    ),
  );

  routes.route('/clients', adminAgentRoutes(deps));
  routes.route('/clients', adminClientDocumentRoutes(deps));
  routes.route('/clients', adminClientRoutes(store));
  routes.route('/email-templates', adminEmailTemplateRoutes(store, deps.mailer !== undefined));
  routes.route('/groups', adminGroupRoutes(store));
  routes.route('/users', adminPeopleRoutes(store));
  routes.route('/keys', adminKeyRoutes(deps.signingKeys));
  return routes;
}
