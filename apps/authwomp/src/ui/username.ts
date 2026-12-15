import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';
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
    { title, user, script: 'username-check' },
    html`<a class="link text-small" href="/account">Back to your account</a>
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="/account/username" data-username-form>
          <h1 class="text-h2 font-bold">${title}</h1>
          <p class="text-base-content/70">
            Yours alone, and the same on every Womp. It is public: what you publish has it in the
            URL.
          </p>
          ${
            user.username === undefined
              ? ''
              : html`<p class="alert alert-warning" id="username-warning">
                  Changing this might break your published URLs. The old ones redirect to the new
                  ones only until someone else takes your old username.
                </p>`
          }
          ${usernameField({
            value,
            error,
            describedBy: user.username === undefined ? undefined : 'username-warning',
          })}
          <div class="card-actions items-center">
            <button class="btn btn-primary" type="submit">Save username</button>
            <a class="btn btn-ghost" href="/account">Cancel</a>
          </div>
        </form>
      </section>`,
  );
}
