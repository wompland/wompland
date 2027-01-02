import { html } from 'hono/html';
import type { MenuApp } from '../core/access.ts';
import type { Identity, Passkey, ProviderId, User } from '../core/account.ts';
import { DISPLAY_NAME_MAX } from '../core/profile.ts';
import type { ConnectedApp } from './connections.ts';
import type { ConnectedAgent } from './agents.ts';
import { appTiles } from './app-tiles.ts';
import { agentsSection } from './agents.ts';
import { connectionsSection } from './connections.ts';
import type { Html } from './layout.ts';
import { layout, pageHeading, pageSection } from './layout.ts';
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
    { title: 'Your account', user, section: 'account', script: 'passkeys' },
    html`${
        props.notice === undefined
          ? ''
          : html`<div
              class="alert ${props.notice.tone === 'success' ? 'alert-success' : 'alert-warning'}"
              role="status"
            >
              <div>${props.notice.text}</div>
            </div>`
      }
      <section class="flex items-center gap-4">
        ${
          user.picture === undefined
            ? ''
            : html`<img
                class="h-16 w-16 border-base-content border-2"
                src="${user.picture}"
                alt=""
              />`
        }
        <div>
          ${pageHeading(user.name)}
          <p class="text-(--muted)">
            Your WompLand
            account${user.isAdmin ? html` · <span class="badge badge-primary">Admin</span>` : ''}
          </p>
        </div>
      </section>
      ${appsSection(props.apps)} ${profileSection(props)} ${signInsSection(props)}
      ${passkeysSection(props.passkeys, props.canRemove)} ${connectionsSection(props.connectedApps)}
      ${agentsSection(props.connectedAgents)}`,
  );
}

function appsSection(apps: MenuApp[]): Html {
  if (apps.length === 0) return html``;
  return pageSection(
    { title: 'Your apps' },
    html`<ul class="grid grid-cols-3 gap-2 sm:grid-cols-4">
      ${appTiles(apps)}
    </ul>`,
  );
}

function profileSection(props: AccountPageProps): Html {
  return pageSection(
    { title: 'Profile' },
    html`<p class="text-(--muted)">Every Womp you sign in to shows these.</p>
      <dl class="divide-base-content -my-3 divide-y-2">
        ${profileRow('Name', nameForm(props.user))}
        ${profileRow('Username', usernameValue(props.user))}
        ${profileRow('Email', emailValue(props.emails, props.email))}
      </dl>`,
  );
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
      class="input input-sm min-w-0 flex-1"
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
        ? html`<span class="text-(--muted)">None yet</span>`
        : html`<span class="font-mono">@${user.username}</span>`
    }
    <a class="link text-small py-1" href="/account/username">
      ${user.username === undefined ? 'Pick a username' : 'Change username'}
    </a>
  </div>`;
}

function emailValue(emails: string[], email: string | undefined): Html {
  if (email === undefined) {
    return html`<span class="text-(--muted)">No confirmed email yet</span>`;
  }
  if (emails.length < 2) return html`<span>${email}</span>`;
  return html`<form class="flex items-center gap-2" method="post" action="/account/primary-email">
    <select class="select select-sm min-w-0 flex-1" name="email" aria-label="Primary email">
      ${emails.map(
        (option) =>
          html`<option value="${option}" ${option === email ? 'selected' : ''}>${option}</option>`,
      )}
    </select>
    <button class="btn btn-sm btn-outline" type="submit">Save email</button>
  </form>`;
}

function signInsSection(props: AccountPageProps): Html {
  return pageSection(
    { title: 'Ways to sign in' },
    html`<ul class="divide-base-content -my-3 divide-y-2">
        ${props.identities.map(
          (identity) =>
            html`<li class="flex flex-wrap items-center justify-between gap-2 py-3">
              <span>
                <span class="font-semibold">${PROVIDER_LABELS[identity.provider]}</span>
                <span class="text-small text-(--muted)">${identityLabel(identity)}</span>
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
              <label class="flex grow flex-col gap-1">
                <span class="caps-label">Email address</span>
                <input class="input input-sm w-full" type="email" name="email" required />
              </label>
              <button class="btn btn-sm btn-outline" type="submit">Add an email address</button>
            </form>`
          : ''
      }`,
  );
}

function removeIdentityForm(identity: Identity): Html {
  return html`<form class="ml-auto" method="post" action="/account/identities/delete">
    <input type="hidden" name="provider" value="${identity.provider}" />
    <input type="hidden" name="subject" value="${identity.subject}" />
    <button class="link text-small py-1" type="submit">Remove</button>
  </form>`;
}

function identityLabel(identity: Identity): string {
  if (identity.provider === 'email') return identity.subject;
  return identity.username ?? identity.verifiedEmails[0] ?? identity.subject;
}

function passkeysSection(passkeys: Passkey[], canRemove: boolean): Html {
  return pageSection(
    { title: 'Passkeys' },
    html`${
        passkeys.length === 0
          ? html`<p class="text-(--muted)">
              A passkey signs you in with your device's fingerprint, face or PIN.
            </p>`
          : html`<ul class="divide-base-content -my-3 divide-y-2">
              ${passkeys.map(
                (passkey) =>
                  html`<li class="flex items-center justify-between gap-2 py-3">
                    <span>
                      <span class="font-semibold">${passkey.name}</span>
                      <span class="text-small text-(--muted)">
                        added ${passkey.createdAt.slice(0, 10)}</span
                      >
                    </span>
                    ${
                      canRemove
                        ? html`<form
                            method="post"
                            action="/account/passkeys/${passkey.credentialId}/delete"
                          >
                            <button class="link text-small py-1" type="submit">Remove</button>
                          </form>`
                        : ''
                    }
                  </li>`,
              )}
            </ul>`
      }
      <div class="flex flex-col gap-2" data-passkey-register hidden>
        <div class="flex flex-wrap items-end gap-2">
          <label class="flex grow flex-col gap-1">
            <span class="caps-label">Passkey name</span>
            <input
              class="input input-sm w-full"
              type="text"
              name="passkey_name"
              placeholder="Such as My laptop"
              maxlength="60"
            />
          </label>
          <button class="btn btn-sm btn-primary" type="button">Add a passkey</button>
        </div>
        <p class="text-error text-small" data-passkey-error role="alert"></p>
      </div>
      <noscript
        ><p class="text-small text-(--muted)">Adding a passkey needs JavaScript.</p></noscript
      >`,
  );
}
