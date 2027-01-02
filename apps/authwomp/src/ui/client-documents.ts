import type { AppAccess, Group } from '../core/access.ts';
import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { Change, Review, Unlisted } from '../core/client-changes.ts';
import type { ClientKey } from '../core/client-authentication.ts';
import { needsAdmin } from '../core/client-changes.ts';
import type { Client, ClientApi } from '../core/client.ts';
import type { StoredDocument } from '../core/client-document.ts';
import { DOCUMENT_PATH } from '../core/client-document.ts';
import { DESTINATION_LABELS, labelOf, meaningOf } from '../core/destinations.ts';
import type { WompScope } from '@wompland/domain';
import { accessFieldset, addressInput, dangerSection, partOfWompLandCheckbox } from './admin.ts';
import { adminPathOf } from './client-path.ts';
import type { Html } from './layout.ts';
import { TO_ADMIN, layout, minute, pageHeading, pageSection } from './layout.ts';

export interface AddAppValues {
  name: string;
  address: string;
  access: AppAccess;
}

/** The form that adds an app by its address. */
export function addAppPage(props: {
  user: User;
  groups: Group[];
  values: AddAppValues;
  error?: string;
}): Html {
  const { values } = props;
  return layout(
    { title: 'Add an app', user: props.user, section: 'admin' },
    html`${pageHeading('Add an app', TO_ADMIN)}
      <form class="flex flex-col gap-4" method="post" action="/admin/clients/by-address">
        ${
          props.error === undefined
            ? ''
            : html`<div class="alert alert-error" role="alert"><div>${props.error}</div></div>`
        }
        <label class="flex flex-col gap-1">
          <span class="caps-label">Name</span>
          <input class="input w-full" name="name" value="${values.name}" maxlength="80" required />
        </label>
        ${addressInput(values.address, true)} ${accessFieldset(values.access, props.groups)}
        <p class="text-small text-(--muted)">
          Start the app first. When it has its own key, it needs no client ID or secret from here.
        </p>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary" type="submit">Add</button>
        </div>
        <p class="text-small text-(--muted)">
          For an app that does not describe itself, such as a static page,
          <a class="link link-primary" href="/admin/clients/new/form">type its settings yourself</a
          >.
        </p>
      </form>`,
  );
}

export interface AppPageProps {
  user: User;
  client: Client;
  document: StoredDocument;
  /** Undefined while no document of the app could be used. */
  review: Review | undefined;
  groups: Group[];
  notice?: string | undefined;
}

/** An app that has an address: what it asks for, and what an admin approved. */
export function appPage(props: AppPageProps): Html {
  const { client, document, review } = props;
  return layout(
    { title: client.name, user: props.user, section: 'admin' },
    html`${pageHeading(client.name, TO_ADMIN)}
      <p class="text-small">Client ID <code class="font-mono wrap-anywhere">${client.id}</code></p>
      ${
        props.notice === undefined
          ? ''
          : html`<div class="alert alert-warning" role="alert"><div>${props.notice}</div></div>`
      }
      ${failureAlert(client, document)} ${review === undefined ? '' : reviewSection(client, review)}
      ${approvedSection(client)} ${accessSection(client, props.groups)} ${addressSection(document)}
      ${dangerSection(client)}`,
  );
}

function failureAlert(client: Client, { address, failure }: StoredDocument): Html {
  if (failure === undefined) return html``;
  const start =
    client.authentication.kind === 'secret'
      ? 'Give the app its client ID and secret, start it, and open this page again.'
      : 'Start the app, and open this page again.';
  const consequence =
    client.redirectUris.length === 0 ? start : 'Everything that was approved goes on working.';
  return html`<div class="alert alert-warning" role="status">
    <div class="flex min-w-0 flex-col gap-1">
      <p>
        AuthWomp has not been able to use
        <code class="font-mono wrap-anywhere">${address}${DOCUMENT_PATH}</code> since
        ${minute(Date.parse(failure.since))}.
      </p>
      <p class="break-words">${failure.reason}</p>
      <p>${consequence}</p>
    </div>
  </div>`;
}

function reviewSection(client: Client, review: Review): Html {
  const { changes, unlisted, missingWomps, unknown } = review;
  return html`<div class="flex flex-col gap-6" id="review">
    ${needsAdmin(review) ? '' : pageSection({ title: 'Nothing to review' }, html``)}
    ${changes.length === 0 ? '' : approveForm(client, changes)}
    ${unlisted.length === 0 ? '' : unlistedSection(client, unlisted)}
    ${missingWomps.map(
      (womp) =>
        html`<p class="text-small">
          ${DESTINATION_LABELS[womp]} is not set up here, so what ${client.name} asks of it cannot
          be approved yet.
        </p>`,
    )}
    ${
      unknown.length === 0
        ? ''
        : html`<p class="text-small">
            This version of AuthWomp does not know
            ${unknown.map(
              (name, index) =>
                html`${index === 0 ? '' : ', '}<code class="font-mono wrap-anywhere"
                    >${name}</code
                  >`,
            )},
            so it cannot be approved. A newer version may know it.
          </p>`
    }
  </div>`;
}

function approveForm(client: Client, changes: Change[]): Html {
  return pageSection(
    { title: `${client.name} asks for this` },
    html`<form class="flex flex-col gap-4" method="post" action="${adminPathOf(client)}/approve">
      <ul class="divide-base-content -my-3 divide-y-2">
        ${changes.map((change) => html`<li class="flex flex-col gap-1 py-3">${changeWords(change)}</li>`)}
      </ul>
      <input type="hidden" name="changes" value="${JSON.stringify(changes)}" />
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-primary" type="submit">Approve</button>
      </div>
    </form>`,
  );
}

function unlistedSection(client: Client, unlisted: Unlisted[]): Html {
  return pageSection(
    { title: `${client.name} no longer asks for this` },
    html`<p class="text-small text-(--muted)">
        It is still approved and goes on working. Leave it when the app only went back to an older
        version. Take it away when it is gone for good.
      </p>
      <ul class="divide-base-content -my-3 divide-y-2">
        ${unlisted.map(
          (item) =>
            html`<li class="flex flex-col items-start gap-2 py-3">
              ${approvedWords(item)}
              ${
                isLast(client, item)
                  ? html`<strong class="text-small">Without it nobody can sign in.</strong>`
                  : ''
              }
              <form class="self-end" method="post" action="${adminPathOf(client)}/take-away">
                <input type="hidden" name="item" value="${JSON.stringify(item)}" />
                <button class="link text-small py-1" type="submit">Take away</button>
              </form>
            </li>`,
        )}
      </ul>`,
  );
}

/** Whether nobody can sign in once `item` is gone. */
function isLast({ redirectUris, authentication }: Client, item: Unlisted): boolean {
  if (item.kind === 'redirect') return redirectUris.length === 1;
  return item.kind === 'key' && authentication.kind === 'keys' && authentication.keys.length === 1;
}

function approvedWords(item: Unlisted): Html {
  switch (item.kind) {
    case 'redirect':
      return html`<span>${redirectWords(item.approved)}</span>`;
    case 'api':
      return html`<span>${apiWords(item.approved)}</span>`;
    case 'scope':
      return html`<span>${scopeWords(item.approved)}</span>${scopeName(item.approved)}`;
    case 'connection':
      return html`<span>${CONNECTION_WORDS}</span>`;
    case 'key':
      return html`<span>${keyWords(item.approved)}</span>`;
  }
}

function changeWords(change: Change): Html {
  switch (change.kind) {
    case 'name':
      return html`<span>Be called <strong>${change.to}</strong></span
        >${now(change.from)}`;
    case 'redirect':
      return html`<span>${redirectWords(change.to)}</span>`;
    case 'home':
      return html`<span>Be in the app menu, which sends people to ${address(change.to)}</span
        >${now(change.from ?? 'not in the menu')}`;
    case 'logo':
      return html`<span>Have the logo ${address(change.to)}</span>${now(change.from ?? 'no logo')}`;
    case 'api':
      return html`<span>${apiWords(change.to)}</span
        >${now(change.from === null ? 'no API' : apiWords(change.from))}`;
    case 'scope':
      return html`<span>${scopeWords(change.to)}</span>${scopeName(change.to)}`;
    case 'connection':
      return html`<span>${CONNECTION_WORDS}</span>`;
    case 'key':
      return html`<span>${keyWords(change.to)}</span>${
          change.endsSecret ? now('its secret, which then stops working') : ''
        }`;
  }
}

const CONNECTION_WORDS =
  'Keep a connection: act for people while they are away, until they disconnect it';

function now(approved: string | Html): Html {
  return html`<span class="text-label text-(--muted) break-words">Now: ${approved}</span>`;
}

function address(url: string): Html {
  return html`<code class="font-mono text-small wrap-anywhere">${url}</code>`;
}

function redirectWords(uri: string): Html {
  return html`People sign in and go back to ${address(uri)}`;
}

function keyWords({ kid }: ClientKey): Html {
  return html`Prove itself with its own key ${address(kid)}`;
}

function apiWords({ destination, address: at }: ClientApi): Html {
  return html`Be the ${DESTINATION_LABELS[destination]} that other womps call, at ${address(at)}`;
}

function scopeWords(scope: WompScope): Html {
  const { destination, allows } = meaningOf(scope);
  return html`<strong>In ${labelOf(destination)}:</strong> ${allows}`;
}

function scopeName(scope: WompScope): Html {
  return html`<span class="text-label text-(--muted)"
    ><code class="font-mono wrap-anywhere">${scope}</code> ·
    ${meaningOf(scope).kind === 'person' ? 'for a signed-in person' : 'as the app itself'}</span
  >`;
}

/** What AuthWomp works with now. */
function approvedSection(client: Client): Html {
  const { redirectUris, homeUrl, logoUrl, api, mayAskFor, mayConnect, authentication } = client;
  const approved = redirectUris.map(redirectWords);
  if (homeUrl !== undefined) approved.push(html`In the app menu, at ${address(homeUrl)}`);
  if (logoUrl !== undefined) approved.push(html`Logo ${address(logoUrl)}`);
  if (api !== undefined) approved.push(apiWords(api));
  approved.push(...mayAskFor.map((scope) => html`${scopeWords(scope)} ${scopeName(scope)}`));
  if (mayConnect) approved.push(html`${CONNECTION_WORDS}`);
  if (authentication.kind === 'keys') approved.push(...authentication.keys.map(keyWords));
  return pageSection(
    { title: 'Approved' },
    html`${
        redirectUris.length === 0
          ? html`<p>No address to go back to yet, so nobody can sign in to it.</p>`
          : ''
      }
      <ul class="divide-base-content -my-3 divide-y-2">
        ${approved.map(approvedItem)}
      </ul>`,
  );
}

function approvedItem(words: Html): Html {
  return html`<li class="flex flex-col gap-1 py-3"><span>${words}</span></li>`;
}

function accessSection(client: Client, groups: Group[]): Html {
  return pageSection(
    { title: 'Access' },
    html`<form class="flex flex-col gap-4" method="post" action="${adminPathOf(client)}/access">
      ${accessFieldset(client.access, groups)} ${partOfWompLandCheckbox(client)}
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-sm btn-primary" type="submit">Save</button>
      </div>
    </form>`,
  );
}

function addressSection({ clientId, address: at }: StoredDocument): Html {
  return pageSection(
    { title: 'App address' },
    html`<form
      class="flex flex-col gap-4"
      method="post"
      action="${adminPathOf({ id: clientId })}/address"
    >
      ${addressInput(at, false)}
      <p class="text-small text-(--muted)">
        Nothing that was approved changes with the address. Clear it to type the settings yourself.
      </p>
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-sm btn-outline" type="submit">Change the address</button>
      </div>
    </form>`,
  );
}
