import { html } from 'hono/html';
import type { Identity, Passkey, ProviderId, User } from '../core/account.ts';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';
import type { SignInOption } from './login.ts';

export interface AccountPageProps {
  user: User;
  identities: Identity[];
  passkeys: Passkey[];
  providers: SignInOption[];
  emailEnabled: boolean;
  /** A one-line confirmation of what just happened, such as a sent link. */
  notice?: string | undefined;
}

const PROVIDER_LABELS: Record<ProviderId, string> = {
  github: 'GitHub',
  wordpress: 'WordPress.com',
  email: 'Email',
};

export function accountPage(props: AccountPageProps): Html {
  const { user } = props;
  return layout(
    { title: 'Your account', user, passkeys: true },
    html`${
        props.notice === undefined
          ? ''
          : html`<div class="alert alert-success" role="status">${props.notice}</div>`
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
      ${signInsCard(props)} ${passkeysCard(props.passkeys)}`,
  );
}

function signInsCard(props: AccountPageProps): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Ways to sign in</h2>
      <ul class="divide-base-300 divide-y-2">
        ${props.identities.map(
          (identity) =>
            html`<li class="flex flex-wrap items-baseline justify-between gap-2 py-3">
              <span class="font-semibold">${PROVIDER_LABELS[identity.provider]}</span>
              <span class="text-small text-base-content/70">${identityLabel(identity)}</span>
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

function identityLabel(identity: Identity): string {
  if (identity.provider === 'email') return identity.subject;
  return identity.username ?? identity.verifiedEmails[0] ?? identity.subject;
}

function passkeysCard(passkeys: Passkey[]): Html {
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
                    <form method="post" action="/account/passkeys/${passkey.credentialId}/delete">
                      <button class="btn btn-sm btn-ghost text-error" type="submit">Remove</button>
                    </form>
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
