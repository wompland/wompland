import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import { DISPLAY_NAME_MAX, USERNAME_MAX } from '../core/account.ts';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';

/** Something an account needs before the person continues to an app. */
export type AccountStep = 'username' | 'email';

/** How asking for an email link went, for the page it sends the person back to. */
export type EmailLinkState = 'sent' | 'failed';

export interface WelcomePageProps {
  user: User;
  /** At least one. */
  steps: AccountStep[];
  /** Where the person goes once the account has everything, already checked. */
  continuation: string;
  values: { name: string; username: string; email: string };
  errors?: { name?: string | undefined; username?: string | undefined; email?: string } | undefined;
  emailLink?: EmailLinkState | undefined;
}

export function welcomePage(props: WelcomePageProps): Html {
  const { steps } = props;
  return layout(
    {
      title: 'Finish your account',
      user: props.user,
      script: steps.includes('username') ? 'username-check' : undefined,
    },
    html`<section>
        <h1 class="text-h1 font-extrabold">Finish your account</h1>
        <p class="text-base-content/70">${introOf(steps)}</p>
      </section>
      ${steps.includes('username') ? usernameCard(props) : ''}
      ${steps.includes('email') ? emailCard(props) : ''}`,
  );
}

function introOf(steps: AccountStep[]): string {
  if (steps.length === 2) {
    return 'WompLand apps need a username and a confirmed email address before you continue.';
  }
  return steps[0] === 'username'
    ? 'Pick a username to continue. Every Womp shows your name and uses your username.'
    : 'Confirm an email address to continue. Womps use it to reach you.';
}

function continuationField(continuation: string): Html {
  return html`<input type="hidden" name="return_to" value="${continuation}" />`;
}

function usernameCard({ values, errors, continuation }: WelcomePageProps): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <form class="card-body gap-4" method="post" action="/account/welcome" data-username-form>
      <h2 class="text-h3 font-bold">Your name and username</h2>
      ${continuationField(continuation)}
      <label class="floating-label">
        <span>Name</span>
        <input
          class="input input-bordered input-sm w-full"
          type="text"
          name="name"
          value="${values.name}"
          maxlength="${DISPLAY_NAME_MAX}"
          autocomplete="name"
          required
        />
      </label>
      ${
        errors?.name === undefined
          ? ''
          : html`<p class="text-error text-small" role="alert">${errors.name}</p>`
      }
      <p class="text-base-content/70">
        Your username is yours alone and the same on every Womp. It is public: what you publish has
        it in the URL.
      </p>
      <label class="floating-label">
        <span>Username</span>
        <input
          class="input input-bordered input-sm w-full"
          type="text"
          name="username"
          value="${values.username}"
          placeholder="Username"
          minlength="2"
          maxlength="${USERNAME_MAX}"
          autocapitalize="none"
          autocomplete="username"
          spellcheck="false"
          aria-describedby="username-message"
          required
        />
      </label>
      <p class="text-error text-small" id="username-message" data-username-message role="status">
        ${errors?.username ?? ''}
      </p>
      <div class="card-actions">
        <button class="btn btn-primary" type="submit">Continue</button>
      </div>
    </form>
  </section>`;
}

function emailCard({ values, errors, continuation, emailLink }: WelcomePageProps): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <form class="card-body gap-4" method="post" action="/account/welcome/email">
      <h2 class="text-h3 font-bold">Your email address</h2>
      ${emailLinkNotice(emailLink)}
      <p class="text-base-content/70">
        We send a link to the address. Open it in this browser to confirm it, and you continue from
        there.
      </p>
      ${continuationField(continuation)}
      <div class="flex flex-wrap items-end gap-2">
        <label class="floating-label grow">
          <span>Email address</span>
          <input
            class="input input-bordered input-sm w-full"
            type="email"
            name="email"
            value="${values.email}"
            placeholder="Email address"
            autocomplete="email"
            required
          />
        </label>
        <button class="btn btn-sm btn-outline" type="submit">
          ${emailLink === 'sent' ? 'Send another link' : 'Send a link'}
        </button>
      </div>
      ${
        errors?.email === undefined
          ? ''
          : html`<p class="text-error text-small" role="alert">${errors.email}</p>`
      }
    </form>
  </section>`;
}

function emailLinkNotice(state: EmailLinkState | undefined): Html | string {
  if (state === undefined) return '';
  if (state === 'failed') {
    return html`<div class="alert alert-warning" role="status">
      We could not send the email. Please try again in a moment.
    </div>`;
  }
  return html`<div class="alert alert-success flex-col items-start gap-1" role="status">
    <span class="font-bold">Check your email</span>
    <span>
      We sent you a link. Open it in this browser to confirm the address. It works once and expires
      in 15 minutes.
    </span>
  </div>`;
}
