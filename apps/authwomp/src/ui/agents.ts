import type { WompScope } from '@wompland/domain';
import { html } from 'hono/html';
import type { Group } from '../core/access.ts';
import type { User } from '../core/account.ts';
import type { AgentGrant, McpServer } from '../core/agent.ts';
import { isOnThisComputer, siteOf } from '../core/agent.ts';
import type { Client } from '../core/client.ts';
import { accessFieldset } from './admin.ts';
import { adminPathOf } from './client-path.ts';
import { grantItem, grantPage } from './connections.ts';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';

/** An agent that someone connected. */
export function agentPage(props: {
  user: User;
  agent: Client;
  groups: Group[];
  failure: string | undefined;
}): Html {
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
          ${accessFieldset(agent.access, props.groups)}
          <div class="card-actions">
            <button class="btn btn-primary" type="submit">Save</button>
          </div>
        </form>
      </section>
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="${adminPathOf(agent)}/delete">
          <h2 class="text-h3 font-bold">Removal</h2>
          <p class="text-small text-base-content/70">
            This also disconnects it for everyone. It comes back when someone connects it again. To
            keep it out, choose <strong>Only these groups</strong> above, with no group. Admins can
            still use it.
          </p>
          <div class="card-actions">
            <button class="btn btn-sm btn-error" type="submit">Delete this agent</button>
          </div>
        </form>
      </section>`,
  );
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
    intro: html`${agent.name}, from <strong>${siteOf(agent)}</strong>, will be able to do this for
      <strong>${user.name}</strong>, even when you are not using it:`,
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
            name: `${agent.name} (${siteOf(agent)}) in ${womp?.name ?? grant.resource}`,
            grant,
            action: `/account/agents/${grant.id}/disconnect`,
          }),
        )}
      </ul>
    </div>
  </section>`;
}
