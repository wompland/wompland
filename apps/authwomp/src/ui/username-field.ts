import { html } from 'hono/html';
import { USERNAME_MAX, USERNAME_MIN } from '../core/profile.ts';
import type { Html } from './layout.ts';

export interface UsernameFieldProps {
  value: string;
  /** What was wrong with the username last sent, if anything. */
  error?: string | undefined;
  /** The id of more text about the field, such as a warning. */
  describedBy?: string | undefined;
}

/**
 * The username input and the line under it where problems show. In a form
 * marked `data-username-form`, username-check.ts checks it as it is typed.
 */
export function usernameField({ value, error, describedBy }: UsernameFieldProps): Html {
  const describedByIds = ['username-message', ...(describedBy === undefined ? [] : [describedBy])];
  return html`<label class="flex flex-col gap-1">
      <span class="caps-label">Username</span>
      <input
        class="input w-full"
        type="text"
        name="username"
        value="${value}"
        minlength="${USERNAME_MIN}"
        maxlength="${USERNAME_MAX}"
        autocapitalize="none"
        autocomplete="username"
        spellcheck="false"
        aria-describedby="${describedByIds.join(' ')}"
        required
      />
    </label>
    <p class="text-error text-small" id="username-message" data-username-message role="status">
      ${error ?? ''}
    </p>`;
}
