import type { DestinationName, WompScope } from '@wompland/domain';
import { html } from 'hono/html';
import type { AppAccess, Group } from '../core/access.ts';
import type { User } from '../core/account.ts';
import { isAgent } from '../core/agent.ts';
import { needsAdmin } from '../core/client-changes.ts';
import type { Authentication } from '../core/client-authentication.ts';
import type { DocumentState } from '../core/client-changes.ts';
import type { Client } from '../core/client.ts';
import {
  DESTINATION_LABELS,
  DESTINATION_NAMES,
  meaningOf,
  WOMP_SCOPES,
} from '../core/destinations.ts';
import type { EmailTemplate } from '../core/email-template.ts';
import type { GroupId, UserId } from '../core/ids.ts';
import type { ScheduledKey, SigningKeyStatus } from '../core/signing-key.ts';
import { adminPathOf } from './client-path.ts';
import { templatesCard } from './email-templates.ts';
import { groupCheckboxes, groupsCard } from './groups.ts';
import { keysCard } from './keys.ts';
import type { Html } from './layout.ts';
import { layout, minute } from './layout.ts';

export function adminPage(props: {
  user: User;
  clients: Client[];
  /** How the apps that have an address stand. */
  documents: DocumentState[];
  templates: EmailTemplate[];
  mailOn: boolean;
  users: User[];
  groups: Group[];
  groupIdsByUser: Map<UserId, GroupId[]>;
  keys: SigningKeyStatus<ScheduledKey>[];
  /** Lists blocked people instead of everyone else. */
  showBlocked: boolean;
}): Html {
  const groupNames = (user: User) => {
    const memberOf = props.groupIdsByUser.get(user.id) ?? [];
    return props.groups.filter(({ id }) => memberOf.includes(id)).map(({ name }) => name);
  };
  return layout(
    { title: 'Admin', user: props.user },
    html`<h1 class="text-h1 font-extrabold">Admin</h1>
      ${reviewNotice(props.documents)} ${clientsCard(props)}
      ${templatesCard(props.templates, props.mailOn)} ${groupsCard(props.groups)}
      ${usersCard(props, groupNames)} ${keysCard(props.keys)}`,
  );
}

/** Names every app that waits for an admin, so that nobody has to open each one to find out. */
function reviewNotice(documents: DocumentState[]): Html {
  const waiting = documents.filter(isWaiting);
  if (waiting.length === 0) return html``;
  return html`<section class="alert alert-warning" role="status">
    <div class="flex flex-col gap-2">
      <h2 class="font-bold">Waiting for your approval</h2>
      <ul class="flex flex-wrap gap-2">
        ${waiting.map(
          ({ client }) =>
            html`<li>
              <a class="btn btn-sm" href="${adminPathOf(client)}">Review ${client.name}</a>
            </li>`,
        )}
      </ul>
    </div>
  </section>`;
}

function isWaiting({ review }: DocumentState): boolean {
  return review !== undefined && needsAdmin(review);
}

function clientsCard({
  clients,
  documents,
  groups,
}: {
  clients: Client[];
  documents: DocumentState[];
  groups: Group[];
}): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <div class="flex items-center justify-between gap-4">
        <h2 class="text-h3 font-bold">Apps</h2>
        <a class="btn btn-sm btn-primary" href="/admin/clients/new">Add an app</a>
      </div>
      ${
        clients.length === 0
          ? html`<p class="text-base-content/70">No apps can sign people in yet.</p>`
          : html`<ul class="divide-base-300 divide-y-2">
              ${clients.map(
                (client) =>
                  html`<li class="flex flex-wrap items-center justify-between gap-2 py-3">
                    <span class="flex flex-col">
                      <a class="link font-semibold" href="${adminPathOf(client)}">${client.name}</a>
                      <code class="text-label text-base-content/70 font-mono break-all"
                        >${client.id}</code
                      >
                      ${isAgent(client) ? html`<span class="badge badge-outline mt-1">Agent</span>` : ''}
                      ${documentStatus(documents.find((state) => state.client.id === client.id))}
                    </span>
                    <span class="text-small text-base-content/70"
                      >${accessSummary(client.access, groups)}</span
                    >
                  </li>`,
              )}
            </ul>`
      }
    </div>
  </section>`;
}

function documentStatus(state: DocumentState | undefined): Html {
  if (state === undefined) return html``;
  const { failure } = state;
  return html`${
    isWaiting(state) ? html`<span class="badge badge-warning mt-1">Something to review</span>` : ''
  }
  ${
    failure === undefined
      ? ''
      : html`<span class="text-label text-base-content/70"
          >Not read since ${minute(Date.parse(failure.since))}</span
        >`
  }`;
}

function accessSummary(access: AppAccess, groups: Group[]): string {
  if (access.kind === 'everyone') return 'Everyone';
  const names = groups.filter(({ id }) => access.groupIds.includes(id)).map(({ name }) => name);
  return names.length === 0 ? 'Admins only' : names.join(', ');
}

function clientKind(client: Client): string {
  return client.authentication.kind === 'public' ? 'Public' : 'Confidential';
}

function usersCard(
  props: { user: User; users: User[]; showBlocked: boolean },
  groupNames: (user: User) => string[],
): Html {
  const self = props.user;
  const blocked = props.users.filter((user) => user.blockedAt !== undefined);
  const active = props.users.filter((user) => user.blockedAt === undefined);
  const users = props.showBlocked ? blocked : active;
  return html`<section class="card bg-base-100 border-base-300 border-2" id="people">
    <div class="card-body gap-4">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <h2 class="text-h3 font-bold">People</h2>
        <div role="tablist" class="tabs tabs-border tabs-sm">
          <a role="tab" class="tab ${props.showBlocked ? '' : 'tab-active'}" href="/admin#people"
            >Active (${active.length})</a
          >
          <a
            role="tab"
            class="tab ${props.showBlocked ? 'tab-active' : ''}"
            href="/admin?people=blocked#people"
            >Blocked (${blocked.length})</a
          >
        </div>
      </div>
      ${users.length === 0 ? html`<p class="text-base-content/70">No one is blocked.</p>` : ''}
      <ul class="divide-base-300 divide-y-2">
        ${users.map(
          (user) =>
            html`<li class="flex flex-wrap items-center justify-between gap-2 py-3">
              <span class="flex flex-col">
                <span
                  ><a class="link font-semibold" href="/admin/users/${user.id}">${user.name}</a
                  >${user.id === self.id ? html` <span class="text-base-content/60">(you)</span>` : ''}</span
                >
                <span class="text-label text-base-content/70"
                  >${[...(user.username === undefined ? [] : [user.username]), `Joined ${user.createdAt.slice(0, 10)}`, ...groupNames(user)].join(' · ')}</span
                >
              </span>
              ${adminToggle(self, user)}
            </li>`,
        )}
      </ul>
    </div>
  </section>`;
}

function adminToggle(self: User, user: User): Html {
  if (user.id === self.id) return html`<span class="badge badge-primary">Admin</span>`;
  return html`<form
    method="post"
    action="/admin/users/${user.id}/admin"
    class="flex items-center gap-2"
  >
    ${user.isAdmin ? html`<span class="badge badge-primary">Admin</span>` : ''}
    <input type="hidden" name="admin" value="${user.isAdmin ? 'off' : 'on'}" />
    <button class="btn btn-xs ${user.isAdmin ? 'btn-ghost' : 'btn-outline'}" type="submit">
      ${user.isAdmin ? 'Remove admin' : 'Make admin'}
    </button>
  </form>`;
}

export interface ClientFormValues {
  name: string;
  redirectUris: string;
  kind: 'confidential' | 'public';
  access: AppAccess;
  homeUrl: string;
  logoUrl: string;
  /** Empty when the app offers other womps nothing. */
  api: DestinationName | '';
  apiAddress: string;
  mayAskFor: WompScope[];
  mayConnect: boolean;
  isPartOfWompLand: boolean;
}

export interface ClientFormProps {
  user: User;
  values: ClientFormValues;
  groups: Group[];
  /** The APIs that apps registered here offer. */
  installed: ReadonlySet<DestinationName>;
  client?: Client | undefined;
  error?: string | undefined;
}

/** The form that registers an app, or edits one when `client` is set. */
export function clientFormPage(props: ClientFormProps): Html {
  const { client, values } = props;
  const title = client === undefined ? 'Register an app' : client.name;
  return layout(
    { title, user: props.user },
    html`<a class="link text-small" href="/admin">Back to admin</a>
      <section class="card bg-base-100 border-base-300 border-2">
        <form
          class="card-body gap-4"
          method="post"
          action="${client === undefined ? '/admin/clients' : adminPathOf(client)}"
        >
          <h1 class="text-h2 font-bold">${title}</h1>
          ${
            client === undefined
              ? ''
              : html`<p class="text-small">
                  Client ID <code class="font-mono">${client.id}</code> · ${clientKind(client)}
                </p>`
          }
          ${
            props.error === undefined
              ? ''
              : html`<div class="alert alert-error" role="alert">${props.error}</div>`
          }
          <label class="flex flex-col gap-1">
            <span class="caps-label">Name</span>
            <input
              class="input input-bordered w-full"
              name="name"
              value="${values.name}"
              maxlength="80"
              required
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="caps-label">Redirect URIs</span>
            <textarea
              class="textarea textarea-bordered w-full font-mono text-small"
              name="redirect_uris"
              rows="4"
              placeholder="https://app.wompland.com/auth/callback"
              required
            >
${values.redirectUris}</textarea>
            <span class="text-label text-base-content/70">
              One per line. Each must use https, or http on localhost.
            </span>
          </label>
          ${client === undefined ? kindFieldset(values.kind) : ''}
          ${accessFieldset(values.access, props.groups)}
          ${urlField('App URL', 'home_url', values.homeUrl, 'Where the app menu sends people. Leave it empty to keep the app out of the menu.')}
          ${urlField('Logo URL', 'logo_url', values.logoUrl, 'A square image for the app menu. Without one, the menu shows the first letter of the name.')}
          ${apiFields(values)}
          ${client?.authentication.kind === 'public' ? '' : scopesFieldset(values, props.installed)}
          ${partOfWompLandCheckbox(values)}
          <div class="card-actions">
            <button class="btn btn-primary" type="submit">
              ${client === undefined ? 'Register' : 'Save'}
            </button>
          </div>
        </form>
      </section>
      ${client === undefined ? '' : html`${addressCard(client)} ${dangerCard(client)}`}`,
  );
}

function kindFieldset(kind: ClientFormValues['kind']): Html {
  return html`<fieldset class="flex flex-col gap-2">
    <legend class="caps-label mb-1">Type</legend>
    <label class="flex items-start gap-2">
      <input
        class="radio radio-sm mt-1"
        type="radio"
        name="kind"
        value="confidential"
        ${kind === 'confidential' ? 'checked' : ''}
      />
      <span>Confidential: a server that can keep a client secret.</span>
    </label>
    <label class="flex items-start gap-2">
      <input
        class="radio radio-sm mt-1"
        type="radio"
        name="kind"
        value="public"
        ${kind === 'public' ? 'checked' : ''}
      />
      <span>Public: a browser or mobile app, which signs in with PKCE alone.</span>
    </label>
  </fieldset>`;
}

export function accessFieldset(access: AppAccess, groups: Group[]): Html {
  return html`<fieldset class="group flex flex-col gap-2">
    <legend class="caps-label mb-1">Who may use it</legend>
    <label class="flex items-center gap-2">
      <input
        class="radio radio-sm"
        type="radio"
        name="access"
        value="everyone"
        ${access.kind === 'everyone' ? 'checked' : ''}
      />
      <span>Everyone with a WompLand account</span>
    </label>
    <label class="flex items-center gap-2">
      <input
        class="radio radio-sm"
        type="radio"
        name="access"
        value="groups"
        ${access.kind === 'groups' ? 'checked' : ''}
      />
      <span>Only these groups</span>
    </label>
    <div class="flex flex-col gap-2 pl-7 group-has-[[value=everyone]:checked]:hidden">
      ${groupCheckboxes(groups, access.kind === 'groups' ? access.groupIds : [])}
    </div>
    <span class="text-label text-base-content/70">
      Admins may use every app. With no group chosen, only they can.
    </span>
  </fieldset>`;
}

function urlField(label: string, name: string, value: string, help: string): Html {
  return html`<label class="flex flex-col gap-1">
    <span class="caps-label">${label}</span>
    <input class="input input-bordered w-full" type="url" name="${name}" value="${value}" />
    <span class="text-label text-base-content/70">${help}</span>
  </label>`;
}

function apiFields(values: ClientFormValues): Html {
  return html`<label class="flex flex-col gap-1">
      <span class="caps-label">API for other womps</span>
      <select class="select select-bordered w-full" name="api">
        <option value="">None</option>
        ${DESTINATION_NAMES.map(
          (name) =>
            html`<option value="${name}" ${values.api === name ? 'selected' : ''}>
              ${DESTINATION_LABELS[name]}
            </option>`,
        )}
      </select>
      <span class="text-label text-base-content/70">
        Set this when other womps call this one with a token.
      </span>
    </label>
    ${urlField('API address', 'api_address', values.apiAddress, "The womp's APP_URL, such as https://opml.wompland.com. Tokens name it exactly.")}`;
}

function scopesFieldset(
  { mayAskFor, mayConnect }: ClientFormValues,
  installed: ReadonlySet<DestinationName>,
): Html {
  const offered = WOMP_SCOPES.filter(
    (scope) => installed.has(meaningOf(scope).destination) || mayAskFor.includes(scope),
  );
  return html`<fieldset class="flex flex-col gap-2">
    <legend class="caps-label mb-1">May ask other womps for</legend>
    ${offered.length === 0 ? html`<p>No app here offers other womps anything yet.</p>` : ''}
    ${offered.map((scope) => scopeCheckbox(scope, mayAskFor.includes(scope)))}
    <label class="mt-2 flex items-start gap-2">
      <input
        class="checkbox checkbox-sm mt-1"
        type="checkbox"
        name="may_connect"
        ${mayConnect ? 'checked' : ''}
      />
      <span class="flex flex-col">
        <span>May keep a connection</span>
        <span class="text-label text-base-content/70">
          It can then act for them while they are away, until they disconnect it.
        </span>
      </span>
    </label>
    <span class="text-label text-base-content/70">Only a confidential app can have these.</span>
  </fieldset>`;
}

export function partOfWompLandCheckbox({
  isPartOfWompLand,
}: Pick<Client, 'isPartOfWompLand'>): Html {
  return html`<label class="flex items-start gap-2">
    <input
      class="checkbox checkbox-sm mt-1"
      type="checkbox"
      name="part_of_wompland"
      ${isPartOfWompLand ? 'checked' : ''}
    />
    <span class="flex flex-col">
      <span>Part of WompLand</span>
      <span class="text-label text-base-content/70">
        Only for WompLand's own womps. People are not asked before it connects, and do not see it
        under Connected apps. It still gets only what you approve.
      </span>
    </span>
  </label>`;
}

export function scopeCheckbox(scope: WompScope, isChecked: boolean): Html {
  const { allows, kind } = meaningOf(scope);
  return html`<label class="flex items-start gap-2">
    <input
      class="checkbox checkbox-sm mt-1"
      type="checkbox"
      name="scopes"
      value="${scope}"
      ${isChecked ? 'checked' : ''}
    />
    <span class="flex flex-col">
      <span>${allows}</span>
      <span class="text-label text-base-content/70">
        <code class="font-mono">${scope}</code> ·
        ${kind === 'person' ? 'for a signed-in person' : 'as the app itself'}
      </span>
    </span>
  </label>`;
}

/** Turns an app whose settings were typed into one that describes itself. */
function addressCard(client: Client): Html {
  if (client.authentication.kind === 'public') return html``;
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <form class="card-body gap-4" method="post" action="${adminPathOf(client)}/address">
      <h2 class="text-h3 font-bold">Let the app describe itself</h2>
      <p class="text-small text-base-content/70">
        AuthWomp then reads these settings from the app, and you approve them. Nothing changes until
        you do.
      </p>
      ${addressInput('', true)}
      <div class="card-actions">
        <button class="btn btn-sm btn-primary" type="submit">Use this address</button>
      </div>
    </form>
  </section>`;
}

export function addressInput(value: string, isRequired: boolean): Html {
  return html`<label class="flex flex-col gap-1">
    <span class="caps-label">Address</span>
    <input
      class="input input-bordered w-full"
      type="url"
      name="address"
      value="${value}"
      placeholder="https://river.wompland.com"
      ${isRequired ? 'required' : ''}
    />
    <span class="text-label text-base-content/70"
      >Where the app runs, the same as its APP_URL.</span
    >
  </label>`;
}

const SECRET_WORDS: Record<Authentication['kind'], { help: string; button: string }> = {
  public: {
    help: 'A secret makes the app confidential. It cannot sign people in until it has the secret.',
    button: 'Add a secret',
  },
  secret: {
    help: 'A new secret replaces the old one at once, so the app stops working until it has the new one.',
    button: 'Replace the secret',
  },
  keys: {
    help: 'The app proves itself with its own key. A secret ends that key at once, so the app stops working until it has the secret. An older version of the app needs one.',
    button: 'Use a secret instead',
  },
};

export function dangerCard(client: Client): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Secret and removal</h2>
      <p class="text-small text-base-content/70">
        ${SECRET_WORDS[client.authentication.kind].help}
      </p>
      <div class="flex flex-wrap gap-2">
        <form method="post" action="${adminPathOf(client)}/secret">
          <button class="btn btn-sm btn-outline" type="submit">
            ${SECRET_WORDS[client.authentication.kind].button}
          </button>
        </form>
        <form method="post" action="${adminPathOf(client)}/delete">
          <button class="btn btn-sm btn-error" type="submit">Delete this app</button>
        </form>
      </div>
    </div>
  </section>`;
}

/** Shown once, right after a secret is made: AuthWomp keeps only its hash. */
export function clientSecretPage(props: { user: User; client: Client; secret?: string }): Html {
  const isWaiting = props.client.redirectUris.length === 0;
  return layout(
    { title: props.client.name, user: props.user },
    html`<section class="card bg-base-100 border-base-300 border-2">
      <div class="card-body gap-4">
        <h1 class="text-h2 font-bold">${props.client.name} is ${isWaiting ? 'added' : 'ready'}</h1>
        <dl class="flex flex-col gap-3">
          <div>
            <dt class="caps-label">Client ID</dt>
            <dd><code class="font-mono break-all">${props.client.id}</code></dd>
          </div>
          ${
            props.secret === undefined
              ? html`<div>
                  <dt class="caps-label">Client secret</dt>
                  <dd>None. This public app signs in with PKCE alone.</dd>
                </div>`
              : html`<div>
                  <dt class="caps-label">Client secret</dt>
                  <dd><code class="font-mono break-all">${props.secret}</code></dd>
                </div>`
          }
        </dl>
        ${
          props.secret === undefined
            ? ''
            : html`<div class="alert alert-warning" role="status">
                Copy the secret now. It will not be shown again.
              </div>`
        }
        ${
          isWaiting
            ? html`<p>
                Put both in the app's settings and start it. Then open the app here, to approve what
                it asks for. Until then nobody can sign in to it.
              </p>`
            : ''
        }
        <div class="card-actions">
          <a class="btn btn-primary" href="${isWaiting ? adminPathOf(props.client) : '/admin'}"
            >${isWaiting ? 'Open the app' : 'Done'}</a
          >
        </div>
      </div>
    </section>`,
  );
}
