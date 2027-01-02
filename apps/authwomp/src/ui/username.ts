import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { Html } from './layout.ts';
import { layout, pageHeading } from './layout.ts';
import { usernameField } from './username-field.ts';

export interface UsernamePageProps {
  user: User;
  value: string;
  error?: string | undefined;
}

/** /account/username: where a person changes their username, or picks one. */
export function usernamePage({ user, value, error }: UsernamePageProps): Html {
  const title = user.username === undefined ? 'Pick a username' : 'Change your username';
  return layout(
    { title, user, section: 'account', script: 'username-check' },
    html`${pageHeading(title, { href: '/account', name: 'Your account' })}
      <form class="flex flex-col gap-4" method="post" action="/account/username" data-username-form>
        <p class="text-(--muted)">
          Yours alone, and the same on every Womp. It is public: what you publish has it in the URL.
        </p>
        ${
          user.username === undefined
            ? ''
            : html`<div class="alert alert-warning" id="username-warning">
                <div>
                  Changing this might break your published URLs. The old ones redirect to the new
                  ones only until someone else takes your old username.
                </div>
              </div>`
        }
        ${usernameField({
          value,
          error,
          describedBy: user.username === undefined ? undefined : 'username-warning',
        })}
        <div class="flex flex-wrap gap-2 items-center">
          <button class="btn btn-primary" type="submit">Save username</button>
          <a class="btn btn-ghost" href="/account">Cancel</a>
        </div>
      </form>`,
  );
}
