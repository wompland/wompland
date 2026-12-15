import { html } from 'hono/html';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';

export interface SignInOption {
  id: string;
  label: string;
}

export interface LoginPageProps {
  providers: SignInOption[];
  emailEnabled: boolean;
  returnTo: string;
}

export function loginPage(props: LoginPageProps): Html {
  const { returnTo } = props;
  return layout(
    { title: 'Sign in', script: 'passkeys' },
    html`<section class="card bg-base-100 border-base-300 border-2">
      <div class="card-body gap-6">
        <div>
          <h1 class="text-h1 font-extrabold">Sign in to WompLand</h1>
          <p class="text-base-content/70 mt-2">One account for every Womp.</p>
        </div>
        ${
          props.providers.length === 0
            ? ''
            : html`<div class="flex flex-col gap-3">
                ${props.providers.map(
                  (provider) =>
                    html`<form method="post" action="/login/${provider.id}">
                      <input type="hidden" name="return_to" value="${returnTo}" />
                      <button class="btn btn-neutral btn-block" type="submit">
                        Continue with ${provider.label}
                      </button>
                    </form>`,
                )}
              </div>`
        }
        <div class="flex flex-col gap-3" data-passkey-signin hidden>
          <button class="btn btn-outline btn-block" type="button" data-return-to="${returnTo}">
            Sign in with a passkey
          </button>
          <p class="text-error text-small" data-passkey-error role="alert"></p>
        </div>
        ${props.emailEnabled ? emailForm(returnTo) : ''}
      </div>
    </section>`,
  );
}

function emailForm(returnTo: string): Html {
  return html`<form class="flex flex-col gap-3" method="post" action="/login/email">
    <div class="divider text-small text-base-content/60 my-0">or get a link by email</div>
    <input type="hidden" name="return_to" value="${returnTo}" />
    <label class="floating-label">
      <span>Email address</span>
      <input
        class="input input-bordered w-full"
        type="email"
        name="email"
        autocomplete="email"
        placeholder="Email address"
        required
      />
    </label>
    <button class="btn btn-primary btn-block" type="submit">Email me a sign-in link</button>
  </form>`;
}

export interface EmailConfirmPageProps {
  token: string;
  /** The address the link was sent to. */
  email: string;
  /** Set when the link adds the address to a signed-in account. */
  linking: boolean;
  /** Whether this browser asked for the link. */
  fromThisBrowser: boolean;
}

/**
 * The page an email link opens. Signing in takes a click, because mail
 * scanners open links on their own and would use up a one-time link. Links
 * still work on another device, so the page names the address and warns when
 * this browser did not ask for the link: someone could send their own link to
 * sign a victim in to the sender's account.
 */
export function emailConfirmPage(props: EmailConfirmPageProps): Html {
  return layout(
    { title: 'Confirm your email' },
    html`<section class="card bg-base-100 border-base-300 border-2">
      <div class="card-body gap-4">
        <h1 class="text-h2 font-bold">Confirm your email</h1>
        <p>
          ${props.linking ? 'You are adding' : 'You are signing in as'}
          <strong class="break-all">${props.email}</strong>${
            props.linking ? ' to your WompLand account.' : '.'
          }
        </p>
        ${
          props.fromThisBrowser
            ? ''
            : html`<p class="alert alert-warning" role="alert">
                This link was requested from another browser or device. Continue only if you asked
                for it.
              </p>`
        }
        <form method="post" action="/login/email/verify">
          <input type="hidden" name="token" value="${props.token}" />
          <button class="btn btn-primary" type="submit">Continue</button>
        </form>
      </div>
    </section>`,
  );
}
