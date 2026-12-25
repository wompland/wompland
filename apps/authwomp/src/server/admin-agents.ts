import { Hono } from 'hono';
import { z } from 'zod';
import { isAgent } from '../core/agent.ts';
import { agentPage } from '../ui/agents.ts';
import type { AdminEnv } from './admin-form.ts';
import { accessFields, parseAccess } from './admin-form.ts';
import type { AppDeps } from './app.ts';

const agentForm = z.object(accessFields);

/** The agents that people connected to womps. An admin chooses who may use each. */
export function adminAgentRoutes({ store, agentDocuments }: AppDeps): Hono<AdminEnv> {
  const routes = new Hono<AdminEnv>();

  routes.get('/:id', async (c, next) => {
    const agent = store.clients.find(c.req.param('id'));
    if (agent === undefined || !isAgent(agent)) return next();
    const failure = await agentDocuments.refresh(agent.id);
    return c.html(
      agentPage({
        user: c.var.session.user,
        agent: store.clients.get(agent.id),
        groups: store.groups.list(),
        failure,
      }),
    );
  });

  routes.post('/:id', async (c, next) => {
    const id = c.req.param('id');
    const found = store.clients.find(id);
    if (found === undefined || !isAgent(found)) return next();
    const access = parseAccess(store, agentForm.parse(await c.req.parseBody({ all: true })));
    const agent = store.clients.get(id);
    store.clients.update(agent.id, { ...agent, access });
    return c.redirect('/admin');
  });

  return routes;
}
