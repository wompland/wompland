import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import type { Connection, PermissionGroup } from '../core/connection.ts';
import { permissionsOf } from '../core/connection.ts';
import type { WompScope } from '@wompland/domain';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';

/** A connection with the app it is for. */
export interface ConnectedApp {
  client: Client;
  connection: Connection;
}

/** Asks before an app may act for the person while they are away. */
export function connectPage(props: {
  user: User;
  client: Client;
  wompScopes: WompScope[];
  /** The /authorize request, which the answer goes back to. */
  action: string;
}): Html {
  const { user, client } = props;
  return grantPage({
    user,
    title: `Connect ${client.name}`,
    intro: html`${client.name} will be able to do this for <strong>${user.name}</strong>, even when
      you are not using it:`,
    wompScopes: props.wompScopes,
    note: html``,
    action: props.action,
  });
}

/** Shows what someone is about to allow, and asks whether they agree. */
export function grantPage(props: {
  user: User;
  /** Without the question mark. */
  title: string;
  intro: Html;
  wompScopes: WompScope[];
  /** What else they should know before they agree. */
  note: Html;
  action: string;
}): Html {
  const { user, title, wompScopes } = props;
  return layout(
    { title, user },
    html`<section class="card bg-base-100 border-base-300 border-2">
      <form class="card-body gap-4" method="post" action="${props.action}">
        <h1 class="text-h2 font-bold">${title}?</h1>
        <p>${props.intro}</p>
        ${permissionList(permissionsOf(wompScopes))} ${props.note}
        <p class="text-small text-base-content/70">
          You can disconnect it at any time on your account page.
        </p>
        <input type="hidden" name="user" value="${user.id}" />
        <input type="hidden" name="scopes" value="${wompScopes.join(' ')}" />
        <div class="card-actions">
          <button class="btn btn-primary" type="submit" name="decision" value="connect">
            Connect
          </button>
          <button class="btn btn-ghost" type="submit" name="decision" value="cancel">Cancel</button>
        </div>
      </form>
    </section>`,
  );
}

export function connectionsCard(apps: ConnectedApp[]): Html {
  if (apps.length === 0) return html``;
  return html`<section class="card bg-base-100 border-base-300 border-2" id="connections">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Connected apps</h2>
      <p class="text-base-content/70">These can act for you while you are not using them.</p>
      <ul class="divide-base-300 divide-y-2">
        ${apps.map(({ client, connection }) =>
          grantItem({
            name: client.name,
            grant: connection,
            action: `/account/connections/${encodeURIComponent(client.id)}/disconnect`,
          }),
        )}
      </ul>
    </div>
  </section>`;
}

type Usage = Pick<Connection, 'connectedAt' | 'lastUsedAt'>;

/** Something a person allowed, with a button that ends it. */
export function grantItem(props: {
  name: string;
  grant: Usage & Pick<Connection, 'wompScopes'>;
  action: string;
}): Html {
  const { name, grant } = props;
  return html`<li class="flex flex-col gap-3 py-3">
    <div class="flex items-center justify-between gap-2">
      <span class="font-semibold">${name}</span>
      <form method="post" action="${props.action}">
        <button
          class="btn btn-sm btn-ghost text-error"
          type="submit"
          aria-label="Disconnect ${name}"
        >
          Disconnect
        </button>
      </form>
    </div>
    <p class="text-small text-base-content/70">${usage(grant)}</p>
    ${permissionList(permissionsOf(grant.wompScopes))}
  </li>`;
}

function permissionList(groups: PermissionGroup[]): Html {
  return html`<dl class="flex flex-col gap-3">
    ${groups.map(
      ({ label, allows }) =>
        html`<div>
          <dt class="font-semibold">In ${label}</dt>
          <dd>
            <ul class="list-disc pl-5">
              ${allows.map((what) => html`<li>${what}</li>`)}
            </ul>
          </dd>
        </div>`,
    )}
  </dl>`;
}

function usage({ connectedAt, lastUsedAt }: Usage): string {
  const used = lastUsedAt === undefined ? 'not used yet' : `last used ${lastUsedAt.slice(0, 10)}`;
  return `Connected ${connectedAt.slice(0, 10)}, ${used}`;
}
