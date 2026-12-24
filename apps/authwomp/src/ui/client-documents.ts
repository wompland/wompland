import type { AppAccess, Group } from '../core/access.ts';
import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { Change, Review, Unlisted } from '../core/client-changes.ts';
import type { ClientKey } from '../core/client-authentication.ts';
import { needsAdmin } from '../core/client-changes.ts';
import type { Client, ClientApi } from '../core/client.ts';
import type { StoredDocument } from '../core/client-document.ts';
import { DOCUMENT_PATH } from '../core/client-document.ts';
import { DESTINATION_LABELS, meaningOf } from '../core/destinations.ts';
import type { WompScope } from '@wompland/domain';
import { accessFieldset, addressInput, dangerCard, partOfWompLandCheckbox } from './admin.ts';
import { adminPathOf } from './client-path.ts';
import type { Html } from './layout.ts';
import { layout, minute } from './layout.ts';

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
    { title: 'Add an app', user: props.user },
    html`<a class="link text-small" href="/admin">Back to admin</a>
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="/admin/clients/by-address">
          <h1 class="text-h2 font-bold">Add an app</h1>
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
          ${addressInput(values.address, true)} ${accessFieldset(values.access, props.groups)}
          <p class="text-small text-base-content/70">
            Start the app first. When it has its own key, it needs no client ID or secret from here.
          </p>
          <div class="card-actions">
            <button class="btn btn-primary" type="submit">Add</button>
          </div>
          <p class="text-small text-base-content/70">
            For an app that does not describe itself, such as a static page,
            <a class="link" href="/admin/clients/new/form">type its settings yourself</a>.
          </p>
        </form>
      </section>`,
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
    { title: client.name, user: props.user },
    html`<a class="link text-small" href="/admin">Back to admin</a>
      <div class="flex flex-col gap-1">
        <h1 class="text-h2 font-bold break-words">${client.name}</h1>
        <p class="text-small">
          Client ID <code class="font-mono wrap-anywhere">${client.id}</code>
        </p>
      </div>
      ${
        props.notice === undefined
          ? ''
          : html`<div class="alert alert-warning" role="alert">${props.notice}</div>`
      }
      ${failureAlert(client, document)} ${review === undefined ? '' : reviewCard(client, review)}
      ${approvedCard(client)} ${accessCard(client, props.groups)} ${addressCard(document)}
      ${dangerCard(client)}`,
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

function reviewCard(client: Client, review: Review): Html {
  const { changes, unlisted, missingWomps, unknown } = review;
  return html`<section class="card bg-base-100 border-base-300 border-2" id="review">
    <div class="card-body gap-4">
      ${needsAdmin(review) ? '' : html`<h2 class="text-h3 font-bold">Nothing to review</h2>`}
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
    </div>
  </section>`;
}

function approveForm(client: Client, changes: Change[]): Html {
  return html`<form
    class="flex flex-col gap-4"
    method="post"
    action="${adminPathOf(client)}/approve"
  >
    <h2 class="text-h3 font-bold">${client.name} asks for this</h2>
    <ul class="divide-base-300 divide-y-2">
      ${changes.map((change) => html`<li class="flex flex-col gap-1 py-3">${changeWords(change)}</li>`)}
    </ul>
    <input type="hidden" name="changes" value="${JSON.stringify(changes)}" />
    <div class="card-actions">
      <button class="btn btn-primary" type="submit">Approve</button>
    </div>
  </form>`;
}

function unlistedSection(client: Client, unlisted: Unlisted[]): Html {
  return html`<div class="flex flex-col gap-2">
    <h2 class="text-h3 font-bold">${client.name} no longer asks for this</h2>
    <p class="text-small text-base-content/70">
      It is still approved and goes on working. Leave it when the app only went back to an older
      version. Take it away when it is gone for good.
    </p>
    <ul class="divide-base-300 divide-y-2">
      ${unlisted.map(
        (item) =>
          html`<li class="flex flex-col items-start gap-2 py-3">
            ${approvedWords(item)}
            ${
              isLast(client, item)
                ? html`<strong class="text-small">Without it nobody can sign in.</strong>`
                : ''
            }
            <form method="post" action="${adminPathOf(client)}/take-away">
              <input type="hidden" name="item" value="${JSON.stringify(item)}" />
              <button class="btn btn-sm btn-outline" type="submit">Take away</button>
            </form>
          </li>`,
      )}
    </ul>
  </div>`;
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
  return html`<span class="text-label text-base-content/70 break-words">Now: ${approved}</span>`;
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
  return html`<strong>In ${DESTINATION_LABELS[destination]}:</strong> ${allows}`;
}

function scopeName(scope: WompScope): Html {
  return html`<span class="text-label text-base-content/70"
    ><code class="font-mono wrap-anywhere">${scope}</code> ·
    ${meaningOf(scope).kind === 'person' ? 'for a signed-in person' : 'as the app itself'}</span
  >`;
}

/** What AuthWomp works with now. */
function approvedCard(client: Client): Html {
  const { redirectUris, homeUrl, logoUrl, api, mayAskFor, mayConnect, authentication } = client;
  const approved = redirectUris.map(redirectWords);
  if (homeUrl !== undefined) approved.push(html`In the app menu, at ${address(homeUrl)}`);
  if (logoUrl !== undefined) approved.push(html`Logo ${address(logoUrl)}`);
  if (api !== undefined) approved.push(apiWords(api));
  approved.push(...mayAskFor.map((scope) => html`${scopeWords(scope)} ${scopeName(scope)}`));
  if (mayConnect) approved.push(html`${CONNECTION_WORDS}`);
  if (authentication.kind === 'keys') approved.push(...authentication.keys.map(keyWords));
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Approved</h2>
      ${
        redirectUris.length === 0
          ? html`<p>No address to go back to yet, so nobody can sign in to it.</p>`
          : ''
      }
      <ul class="divide-base-300 divide-y-2">
        ${approved.map(approvedItem)}
      </ul>
    </div>
  </section>`;
}

function approvedItem(words: Html): Html {
  return html`<li class="flex flex-col gap-1 py-3"><span>${words}</span></li>`;
}

function accessCard(client: Client, groups: Group[]): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <form class="card-body gap-4" method="post" action="${adminPathOf(client)}/access">
      ${accessFieldset(client.access, groups)} ${partOfWompLandCheckbox(client)}
      <div class="card-actions">
        <button class="btn btn-sm btn-primary" type="submit">Save</button>
      </div>
    </form>
  </section>`;
}

function addressCard({ clientId, address: at }: StoredDocument): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <form class="card-body gap-4" method="post" action="${adminPathOf({ id: clientId })}/address">
      ${addressInput(at, false)}
      <p class="text-small text-base-content/70">
        Nothing that was approved changes with the address. Clear it to type the settings yourself.
      </p>
      <div class="card-actions">
        <button class="btn btn-sm btn-outline" type="submit">Change the address</button>
      </div>
    </form>
  </section>`;
}
