import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { ProfileStep } from '../core/profile.ts';
import { DISPLAY_NAME_MAX } from '../core/profile.ts';
import type { Html } from './layout.ts';
import { layout, pageHeading, pageSection } from './layout.ts';
import { usernameField } from './username-field.ts';

/** How asking for an email link went, for the page it sends the person back to. */
export type EmailLinkState = 'sent' | 'failed';

export interface WelcomePageProps {
  user: User;
  /** At least one. */
  steps: ProfileStep[];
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
    html`${pageHeading('Finish your account')}
      <p class="text-(--muted)">${introOf(steps)}</p>

      ${steps.includes('username') ? usernameSection(props) : ''}
      ${steps.includes('email') ? emailSection(props) : ''}`,
  );
}

function introOf(steps: ProfileStep[]): string {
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

function usernameSection({ values, errors, continuation }: WelcomePageProps): Html {
  return pageSection(
    { title: 'Your name and username' },
    html`<form
      class="flex flex-col gap-4"
      method="post"
      action="/account/welcome"
      data-username-form
    >
      ${continuationField(continuation)}
      <label class="flex flex-col gap-1">
        <span class="caps-label">Name</span>
        <input
          class="input w-full"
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
      <p class="text-(--muted)">
        Your username is yours alone and the same on every Womp. It is public: what you publish has
        it in the URL.
      </p>
      ${usernameField({ value: values.username, error: errors?.username })}
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-primary" type="submit">Continue</button>
      </div>
    </form>`,
  );
}

function emailSection({ values, errors, continuation, emailLink }: WelcomePageProps): Html {
  return pageSection(
    { title: 'Your email address' },
    html`<form class="flex flex-col gap-4" method="post" action="/account/welcome/email">
      ${emailLinkNotice(emailLink)}
      <p class="text-(--muted)">
        We send a link to the address. Open it in this browser to confirm it, and you continue from
        there.
      </p>
      ${continuationField(continuation)}
      <div class="flex flex-wrap items-end gap-2">
        <label class="flex grow flex-col gap-1">
          <span class="caps-label">Email address</span>
          <input
            class="input input-sm w-full"
            type="email"
            name="email"
            value="${values.email}"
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
    </form>`,
  );
}

function emailLinkNotice(state: EmailLinkState | undefined): Html | string {
  if (state === undefined) return '';
  if (state === 'failed') {
    return html`<div class="alert alert-warning" role="status">
      <div>We could not send the email. Please try again in a moment.</div>
    </div>`;
  }
  return html`<div class="alert alert-success" role="status">
    <div>
      <p class="font-bold">Check your email</p>
      <p>
        We sent you a link. Open it in this browser to confirm the address. It works once and
        expires in 15 minutes.
      </p>
    </div>
  </div>`;
}
