import type { DestinationName, WompScope } from '@wompland/domain';
import { html } from 'hono/html';
import type { AppAccess, Group } from '../core/access.ts';
import type { User } from '../core/account.ts';
import type { AgentGrant, McpServer } from '../core/agent.ts';
import { isOnThisComputer } from '../core/agent.ts';
import type { Client } from '../core/client.ts';
import { meaningOf, WOMP_SCOPES } from '../core/destinations.ts';
import { accessFieldset, scopeCheckbox } from './admin.ts';
import { adminPathOf } from './client-path.ts';
import { grantItem, grantPage } from './connections.ts';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';

export interface AgentFormValues {
  address: string;
  access: AppAccess;
  mayAskFor: WompScope[];
}

interface Choices {
  groups: Group[];
  /** The APIs that apps registered here offer. */
  installed: ReadonlySet<DestinationName>;
}

export function addAgentPage(
  props: Choices & { user: User; values: AgentFormValues; error?: string },
): Html {
  const { values, error } = props;
  return layout(
    { title: 'Add an agent', user: props.user },
    html`<a class="link text-small" href="/admin">Back to admin</a>
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="/admin/clients/agents">
          <h1 class="text-h2 font-bold">Add an agent</h1>
          <p>
            An agent, such as Claude, works in a womp for someone who connects it to that womp's MCP
            server.
          </p>
          ${error === undefined ? '' : html`<div class="alert alert-error" role="alert">${error}</div>`}
          <label class="flex flex-col gap-1">
            <span class="caps-label">Address of its document</span>
            <input
              class="input input-bordered w-full"
              type="url"
              name="address"
              value="${values.address}"
              placeholder="https://claude.ai/oauth/mcp-oauth-client-metadata"
              required
            />
            <span class="text-label text-base-content/70">
              The maker of the agent publishes this. It is also the agent's client ID.
            </span>
          </label>
          ${scopesFieldset(values.mayAskFor, props.installed)}
          ${accessFieldset(values.access, props.groups)}
          <div class="card-actions">
            <button class="btn btn-primary" type="submit">Add</button>
          </div>
        </form>
      </section>`,
  );
}

/** An agent that an admin added. */
export function agentPage(
  props: Choices & { user: User; agent: Client; failure: string | undefined },
): Html {
  const { agent, failure } = props;
  return layout(
    { title: agent.name, user: props.user },
    html`<a class="link text-small" href="/admin">Back to admin</a>
      ${
        failure === undefined
          ? ''
          : html`<div class="alert alert-warning" role="alert">
              Its document cannot be used now, so what it said before still counts. ${failure}
            </div>`
      }
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="${adminPathOf(agent)}">
          <h1 class="text-h2 font-bold">${agent.name}</h1>
          <p class="text-small">
            Agent · Client ID <code class="font-mono break-all">${agent.id}</code>
          </p>
          <div>
            <h2 class="caps-label">Sends people back to</h2>
            <ul class="font-mono text-small break-all">
              ${agent.redirectUris.map((uri) => html`<li>${uri}</li>`)}
            </ul>
          </div>
          ${scopesFieldset(agent.mayAskFor, props.installed)}
          ${accessFieldset(agent.access, props.groups)}
          <div class="card-actions">
            <button class="btn btn-primary" type="submit">Save</button>
          </div>
        </form>
      </section>
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="${adminPathOf(agent)}/delete">
          <h2 class="text-h3 font-bold">Removal</h2>
          <p class="text-small text-base-content/70">This also disconnects it for everyone.</p>
          <div class="card-actions">
            <button class="btn btn-sm btn-error" type="submit">Delete this agent</button>
          </div>
        </form>
      </section>`,
  );
}

function scopesFieldset(mayAskFor: WompScope[], installed: ReadonlySet<DestinationName>): Html {
  const offered = WOMP_SCOPES.filter((scope) => {
    const { destination, kind } = meaningOf(scope);
    return kind === 'person' && (installed.has(destination) || mayAskFor.includes(scope));
  });
  return html`<fieldset class="flex flex-col gap-2">
    <legend class="caps-label mb-1">May ask people for</legend>
    ${offered.length === 0 ? html`<p>No app here offers anything yet.</p>` : ''}
    ${offered.map((scope) => scopeCheckbox(scope, mayAskFor.includes(scope)))}
  </fieldset>`;
}

/** Asks before an agent may work in a womp for the person. */
export function connectAgentPage(props: {
  user: User;
  agent: Client;
  mcp: McpServer;
  wompScopes: WompScope[];
  redirectUri: string;
  /** The /authorize request, which the answer goes back to. */
  action: string;
}): Html {
  const { user, agent, mcp, redirectUri } = props;
  return grantPage({
    user,
    title: `Connect ${agent.name} to ${mcp.womp.name}`,
    intro: html`${agent.name} will be able to do this for <strong>${user.name}</strong>, even when
      you are not using it:`,
    wompScopes: props.wompScopes,
    note: isOnThisComputer(redirectUri)
      ? html`<div class="alert alert-warning" role="alert">
          This goes back to a program on this computer (${new URL(redirectUri).host}). Any program
          here can say that it is ${agent.name}. Connect only if you just asked it to.
        </div>`
      : html`<p>You go back to <strong>${new URL(redirectUri).host}</strong> after this.</p>`,
    action: props.action,
  });
}

/** What the person let an agent do, with the agent and the womp it is for. */
export interface ConnectedAgent {
  grant: AgentGrant;
  agent: Client;
  /** Undefined when the womp is no longer there. */
  womp: Client | undefined;
}

export function agentsCard(agents: ConnectedAgent[]): Html {
  if (agents.length === 0) return html``;
  return html`<section class="card bg-base-100 border-base-300 border-2" id="agents">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Connected agents</h2>
      <p class="text-base-content/70">
        These can work in your womps. One that you do not use for 90 days is disconnected.
      </p>
      <ul class="divide-base-300 divide-y-2">
        ${agents.map(({ grant, agent, womp }) =>
          grantItem({
            name: `${agent.name} in ${womp?.name ?? grant.resource}`,
            grant,
            action: `/account/agents/${grant.id}/disconnect`,
          }),
        )}
      </ul>
    </div>
  </section>`;
}
