import { html } from 'hono/html';
import type { MenuApp } from '../core/access.ts';
import type { Identity, Passkey, ProviderId, User } from '../core/account.ts';
import { DISPLAY_NAME_MAX } from '../core/profile.ts';
import type { ConnectedApp } from './connections.ts';
import type { ConnectedAgent } from './agents.ts';
import { agentsCard } from './agents.ts';
import { connectionsCard } from './connections.ts';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';
import type { SignInOption } from './login.ts';

export interface AccountPageProps {
  user: User;
  identities: Identity[];
  passkeys: Passkey[];
  providers: SignInOption[];
  apps: MenuApp[];
  connectedApps: ConnectedApp[];
  connectedAgents: ConnectedAgent[];
  /** Every verified email the person has, to choose the primary one from. */
  emails: string[];
  /** The email Womps get, from emailOf. */
  email: string | undefined;
  emailEnabled: boolean;
  /** False when the user has one way to sign in left, so it cannot be removed. */
  canRemove: boolean;
  /** A one-line message about what just happened, such as a sent link. */
  notice?: Notice | undefined;
}

export interface Notice {
  tone: 'success' | 'warning';
  text: string;
}

const PROVIDER_LABELS: Record<ProviderId, string> = {
  github: 'GitHub',
  wordpress: 'WordPress.com',
  email: 'Email',
};

export function accountPage(props: AccountPageProps): Html {
  const { user } = props;
  return layout(
    { title: 'Your account', user, script: 'passkeys' },
    html`${
        props.notice === undefined
          ? ''
          : html`<div
              class="alert ${props.notice.tone === 'success' ? 'alert-success' : 'alert-warning'}"
              role="status"
            >
              ${props.notice.text}
            </div>`
      }
      <section class="flex items-center gap-4">
        ${
          user.picture === undefined
            ? ''
            : html`<img class="h-16 w-16 border-2 border-base-300" src="${user.picture}" alt="" />`
        }
        <div>
          <h1 class="text-h1 font-extrabold">${user.name}</h1>
          <p class="text-base-content/70">
            Your WompLand
            account${user.isAdmin ? html` · <span class="badge badge-primary">Admin</span>` : ''}
          </p>
        </div>
      </section>
      ${appsCard(props.apps)} ${profileCard(props)} ${signInsCard(props)}
      ${passkeysCard(props.passkeys, props.canRemove)} ${connectionsCard(props.connectedApps)}
      ${agentsCard(props.connectedAgents)}`,
  );
}

function appsCard(apps: MenuApp[]): Html {
  if (apps.length === 0) return html``;
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Your apps</h2>
      <ul class="grid grid-cols-3 gap-2 sm:grid-cols-4">
        ${apps.map(
          (app) =>
            html`<li>
              <a
                class="hover:bg-base-200 flex flex-col items-center gap-2 p-3 text-center text-small"
                href="${app.url}"
              >
                ${
                  app.logo === undefined
                    ? html`<span
                        class="bg-neutral text-neutral-content flex h-12 w-12 items-center justify-center text-h3 font-bold"
                        aria-hidden="true"
                        >${app.name.slice(0, 1).toUpperCase()}</span
                      >`
                    : html`<img class="h-12 w-12" src="${app.logo}" alt="" />`
                }
                <span class="break-words">${app.name}</span>
              </a>
            </li>`,
        )}
      </ul>
    </div>
  </section>`;
}

function profileCard(props: AccountPageProps): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Profile</h2>
      <p class="text-base-content/70">Every Womp you sign in to shows these.</p>
      <dl class="divide-base-300 divide-y-2">
        ${profileRow('Name', nameForm(props.user))}
        ${profileRow('Username', usernameValue(props.user))}
        ${profileRow('Email', emailValue(props.emails, props.email))}
      </dl>
    </div>
  </section>`;
}

/** One labelled row of the profile: the label above the value on phones, beside it on wider screens. */
function profileRow(label: string, value: Html): Html {
  return html`<div class="grid gap-2 py-3 sm:grid-cols-[7rem_1fr] sm:items-center sm:gap-4">
    <dt class="caps-label">${label}</dt>
    <dd>${value}</dd>
  </div>`;
}

function nameForm(user: User): Html {
  return html`<form class="flex items-center gap-2" method="post" action="/account/name">
    <input
      class="input input-bordered input-sm min-w-0 flex-1"
      type="text"
      name="name"
      value="${user.name}"
      maxlength="${DISPLAY_NAME_MAX}"
      autocomplete="name"
      aria-label="Name"
      required
    />
    <button class="btn btn-sm btn-outline" type="submit">Save name</button>
  </form>`;
}

function usernameValue(user: User): Html {
  return html`<div class="flex flex-wrap items-center justify-between gap-2">
    ${
      user.username === undefined
        ? html`<span class="text-base-content/70">None yet</span>`
        : html`<span class="font-mono">@${user.username}</span>`
    }
    <a class="btn btn-sm btn-outline" href="/account/username">
      ${user.username === undefined ? 'Pick a username' : 'Change username'}
    </a>
  </div>`;
}

function emailValue(emails: string[], email: string | undefined): Html {
  if (email === undefined) {
    return html`<span class="text-base-content/70">No confirmed email yet</span>`;
  }
  if (emails.length < 2) return html`<span>${email}</span>`;
  return html`<form class="flex items-center gap-2" method="post" action="/account/primary-email">
    <select
      class="select select-bordered select-sm min-w-0 flex-1"
      name="email"
      aria-label="Primary email"
    >
      ${emails.map(
        (option) =>
          html`<option value="${option}" ${option === email ? 'selected' : ''}>${option}</option>`,
      )}
    </select>
    <button class="btn btn-sm btn-outline" type="submit">Save email</button>
  </form>`;
}

function signInsCard(props: AccountPageProps): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Ways to sign in</h2>
      <ul class="divide-base-300 divide-y-2">
        ${props.identities.map(
          (identity) =>
            html`<li class="flex flex-wrap items-center justify-between gap-2 py-3">
              <span>
                <span class="font-semibold">${PROVIDER_LABELS[identity.provider]}</span>
                <span class="text-small text-base-content/70">${identityLabel(identity)}</span>
              </span>
              ${props.canRemove ? removeIdentityForm(identity) : ''}
            </li>`,
        )}
      </ul>
      <div class="flex flex-wrap gap-2">
        ${props.providers.map(
          (provider) =>
            html`<form method="post" action="/account/link/${provider.id}">
              <button class="btn btn-sm btn-outline" type="submit">Add ${provider.label}</button>
            </form>`,
        )}
      </div>
      ${
        props.emailEnabled
          ? html`<form
              class="flex flex-wrap items-end gap-2"
              method="post"
              action="/account/link/email"
            >
              <label class="floating-label grow">
                <span>Email address</span>
                <input
                  class="input input-bordered input-sm w-full"
                  type="email"
                  name="email"
                  placeholder="Email address"
                  required
                />
              </label>
              <button class="btn btn-sm btn-outline" type="submit">Add an email address</button>
            </form>`
          : ''
      }
    </div>
  </section>`;
}

function removeIdentityForm(identity: Identity): Html {
  return html`<form method="post" action="/account/identities/delete">
    <input type="hidden" name="provider" value="${identity.provider}" />
    <input type="hidden" name="subject" value="${identity.subject}" />
    <button class="btn btn-sm btn-ghost text-error" type="submit">Remove</button>
  </form>`;
}

function identityLabel(identity: Identity): string {
  if (identity.provider === 'email') return identity.subject;
  return identity.username ?? identity.verifiedEmails[0] ?? identity.subject;
}

function passkeysCard(passkeys: Passkey[], canRemove: boolean): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Passkeys</h2>
      ${
        passkeys.length === 0
          ? html`<p class="text-base-content/70">
              A passkey signs you in with your device's fingerprint, face or PIN.
            </p>`
          : html`<ul class="divide-base-300 divide-y-2">
              ${passkeys.map(
                (passkey) =>
                  html`<li class="flex items-center justify-between gap-2 py-3">
                    <span>
                      <span class="font-semibold">${passkey.name}</span>
                      <span class="text-small text-base-content/70">
                        added ${passkey.createdAt.slice(0, 10)}</span
                      >
                    </span>
                    ${
                      canRemove
                        ? html`<form
                            method="post"
                            action="/account/passkeys/${passkey.credentialId}/delete"
                          >
                            <button class="btn btn-sm btn-ghost text-error" type="submit">
                              Remove
                            </button>
                          </form>`
                        : ''
                    }
                  </li>`,
              )}
            </ul>`
      }
      <div class="flex flex-col gap-2" data-passkey-register hidden>
        <div class="flex flex-wrap items-end gap-2">
          <label class="floating-label grow">
            <span>Passkey name</span>
            <input
              class="input input-bordered input-sm w-full"
              type="text"
              name="passkey_name"
              placeholder="Passkey name, such as My laptop"
              maxlength="60"
            />
          </label>
          <button class="btn btn-sm btn-primary" type="button">Add a passkey</button>
        </div>
        <p class="text-error text-small" data-passkey-error role="alert"></p>
      </div>
      <noscript
        ><p class="text-small text-base-content/70">Adding a passkey needs JavaScript.</p></noscript
      >
    </div>
  </section>`;
}
