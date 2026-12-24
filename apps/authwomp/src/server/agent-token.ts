import type { WompScope } from '@wompland/domain';
import type { User } from '../core/account.ts';
import type { McpServer } from '../core/agent.ts';
import { mcpServerAt } from '../core/agent.ts';
import type { Client } from '../core/client.ts';
import { allowedScopes } from '../core/client.ts';
import { scopesForToken } from '../core/destinations.ts';
import { OAuthError } from '../core/errors.ts';
import type { AppDeps } from './app.ts';
import { authorizedUser, userMayUse } from './apps.ts';
import { issueToken } from './destination-token.ts';
import type { RedeemedCode } from './store/grants.ts';

/**
 * Claude gets a new token when less than 5 minutes are left, so it would replace a shorter one
 * at every call. It is also how long an agent can go on after its grant ends.
 */
export const AGENT_TOKEN_LIFETIME_SECONDS = 15 * 60;

/** Trades an agent's code for its first tokens. The grant is stored before anything is awaited. */
export function connectAgent(
  deps: AppDeps,
  { agent, user, resources }: { agent: Client; user: User; resources: string[] },
  grant: RedeemedCode & { resource: string },
) {
  const access = accessOf(deps, { agent, user, resources }, grant);
  return tokensFor(deps, access, deps.store.agentGrants.create(grant));
}

/** Trades an agent's refresh token for a new one, and an access token. */
export function refreshAgent(
  deps: AppDeps,
  agent: Client,
  { refreshToken, resources }: { refreshToken: string | undefined; resources: string[] },
) {
  if (refreshToken === undefined) {
    throw new OAuthError('invalid_request', 'refresh_token is required.');
  }
  const grant = deps.store.agentGrants.findByToken(refreshToken);
  if (grant === undefined || grant.clientId !== agent.id) {
    throw new OAuthError('invalid_grant', 'The refresh token is invalid, replaced or not yours.');
  }
  const user = authorizedUser(deps, agent, grant);
  const access = accessOf(deps, { agent, user, resources }, grant);
  return tokensFor(deps, access, deps.store.agentGrants.renew(refreshToken));
}

interface Access {
  agent: Client;
  user: User;
  mcp: McpServer;
  scopes: WompScope[];
}

/** What the agent may still do with a grant. Throws an OAuthError when that is nothing. */
function accessOf(
  deps: AppDeps,
  { agent, user, resources }: { agent: Client; user: User; resources: string[] },
  { resource, wompScopes }: { resource: string; wompScopes: WompScope[] },
): Access {
  // An agent that leaves it out can only mean the one that the person agreed to.
  if (resources.some((named) => named !== resource)) {
    throw new OAuthError('invalid_target', 'The person agreed to another resource.');
  }
  const mcp = mcpServerAt(resource, deps.store.clients.list());
  if (mcp === undefined) throw new OAuthError('invalid_grant', 'The womp is no longer there.');
  if (!userMayUse(deps, user, mcp.womp)) {
    throw new OAuthError('invalid_grant', `This account may not use ${mcp.womp.name}.`);
  }
  const scopes = scopesForToken({
    destination: mcp.destination,
    kind: 'person',
    requested: undefined,
    allowed: allowedScopes(agent, wompScopes),
  });
  return { agent, user, mcp, scopes };
}

async function tokensFor(
  deps: AppDeps,
  { agent, user, mcp, scopes }: Access,
  refreshToken: string,
) {
  const token = await issueToken(deps, {
    client: agent,
    destination: mcp.destination,
    audience: mcp.address,
    subject: user.id,
    scopes,
    lifetimeSeconds: AGENT_TOKEN_LIFETIME_SECONDS,
  });
  return { ...token, refresh_token: refreshToken };
}
