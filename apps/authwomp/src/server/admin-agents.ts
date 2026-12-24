import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { isAgent, parseAgentAddress } from '../core/agent.ts';
import { InvalidDocumentError } from '../core/client-document.ts';
import { InvalidClientError } from '../core/client.ts';
import { installedApis } from '../core/client-changes.ts';
import { isWompScope, meaningOf } from '../core/destinations.ts';
import type { AgentFormValues } from '../ui/agents.ts';
import { addAgentPage, agentPage } from '../ui/agents.ts';
import { adminPathOf } from '../ui/client-path.ts';
import type { AdminEnv } from './admin-form.ts';
import {
  accessFields,
  assertNameIsFree,
  checkboxValues,
  parseAccess,
  parseClientName,
} from './admin-form.ts';
import type { AppDeps } from './app.ts';
import type { Store } from './store/store.ts';

const agentForm = z.object({
  ...accessFields,
  address: z.string().trim().default(''),
  scopes: checkboxValues,
});

const NEW_AGENT: AgentFormValues = {
  address: '',
  access: { kind: 'groups', groupIds: [] },
  mayAskFor: [],
};

/** The agents that people may connect to womps. An admin adds each by the address of its document. */
export function adminAgentRoutes({ store, agentDocuments }: AppDeps): Hono<AdminEnv> {
  const routes = new Hono<AdminEnv>();

  routes.get('/new/agent', (c) =>
    c.html(addAgentPage({ user: c.var.session.user, ...choicesIn(store), values: NEW_AGENT })),
  );

  routes.post('/agents', async (c) => {
    const { user } = c.var.session;
    const values = await readForm(c, store);
    try {
      const id = parseAgentAddress(values.address);
      const { name, redirectUris } = await agentDocuments.read(id);
      // Nothing is awaited from here on, so that two requests cannot both find something free.
      assertNameIsFree(store, parseClientName(name));
      if (store.clients.find(id) !== undefined) {
        throw new InvalidClientError('This agent is already here.');
      }
      const agent = store.clients.create({
        id,
        name,
        redirectUris,
        authentication: { kind: 'public' },
        access: values.access,
        mayAskFor: values.mayAskFor,
        mayConnect: false,
        isPartOfWompLand: false,
        createdBy: user.id,
      });
      return c.redirect(adminPathOf(agent));
    } catch (error) {
      if (!(error instanceof InvalidClientError || error instanceof InvalidDocumentError)) {
        throw error;
      }
      const page = { user, ...choicesIn(store), values, error: error.message };
      return c.html(addAgentPage(page), 400);
    }
  });

  routes.get('/:id', async (c, next) => {
    const agent = store.clients.find(c.req.param('id'));
    if (agent === undefined || !isAgent(agent)) return next();
    const failure = await agentDocuments.refresh(agent.id);
    return c.html(
      agentPage({
        user: c.var.session.user,
        agent: store.clients.get(agent.id),
        ...choicesIn(store),
        failure,
      }),
    );
  });

  routes.post('/:id', async (c, next) => {
    const id = c.req.param('id');
    const found = store.clients.find(id);
    if (found === undefined || !isAgent(found)) return next();
    const { access, mayAskFor } = await readForm(c, store);
    const agent = store.clients.get(id);
    store.clients.update(agent.id, { ...agent, access, mayAskFor });
    return c.redirect('/admin');
  });

  return routes;
}

function choicesIn(store: Store) {
  return { groups: store.groups.list(), installed: installedApis(store.clients.list()) };
}

async function readForm(c: Context, store: Store): Promise<AgentFormValues> {
  const form = agentForm.parse(await c.req.parseBody({ all: true }));
  return {
    address: form.address,
    access: parseAccess(store, form),
    mayAskFor: form.scopes
      .filter(isWompScope)
      .filter((scope) => meaningOf(scope).kind === 'person'),
  };
}
