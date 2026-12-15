import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';

/** Blocking and deleting a person, on their admin page. */
export function personAccessCard(self: User, person: User): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Access</h2>
      ${person.id === self.id ? ownAccountNote() : personActions(person)}
    </div>
  </section>`;
}

function ownAccountNote(): Html {
  return html`<p class="text-small text-base-content/70">
    This is your account. Another admin can block or delete it.
  </p>`;
}

function personActions(person: User): Html {
  return html`${person.blockedAt === undefined ? blockForm(person) : unblockForm(person)}
    <div class="flex flex-col gap-2">
      <p class="text-small text-base-content/70">
        Deleting removes the account for good. If they sign in again, they get a new, empty account.
      </p>
      <div>
        <a class="btn btn-sm btn-outline btn-error" href="/admin/users/${person.id}/delete"
          >Delete account…</a
        >
      </div>
    </div>`;
}

function blockForm(person: User): Html {
  return html`<form
    class="flex flex-col gap-2"
    method="post"
    action="/admin/users/${person.id}/block"
  >
    <p class="text-small text-base-content/70">
      Blocking signs them out of AuthWomp and every app, and stops them signing in. You can unblock
      them later.
    </p>
    <div>
      <button class="btn btn-sm btn-warning" type="submit">Block</button>
    </div>
  </form>`;
}

function unblockForm(person: User): Html {
  return html`<div class="alert alert-warning" role="status">
      <span>Blocked on ${person.blockedAt?.slice(0, 10)}. They cannot sign in.</span>
    </div>
    <form method="post" action="/admin/users/${person.id}/unblock">
      <button class="btn btn-sm btn-primary" type="submit">Unblock</button>
    </form>`;
}

/** Asks before an account is deleted, and says what deleting leaves behind. */
export function deletePersonPage(props: { user: User; person: User }): Html {
  const { person } = props;
  return layout(
    { title: `Delete ${person.name}`, user: props.user },
    html`<a class="link text-small" href="/admin/users/${person.id}">Back to ${person.name}</a>
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="/admin/users/${person.id}/delete">
          <h1 class="text-h2 font-bold">Delete ${person.name}?</h1>
          <p>
            This deletes ${person.name}'s WompLand account: their sign-ins, passkeys, sessions, app
            tokens and group memberships. Apps and email templates they created stay, and are
            credited to you. This cannot be undone.
          </p>
          <div class="alert alert-warning" role="status">
            <span
              >Data in other Womps, such as TubeWomp pipes and RiverWomp rivers, is not removed. It
              stays tied to the old account id <code class="font-mono">${person.id}</code>, which no
              new account will get.</span
            >
          </div>
          ${
            person.blockedAt === undefined
              ? html`<p class="text-small text-base-content/70">
                  To keep someone out, block them instead. A deleted person can sign up again.
                </p>`
              : ''
          }
          <div class="card-actions">
            <button class="btn btn-error" type="submit">Delete account</button>
            <a class="btn btn-ghost" href="/admin/users/${person.id}">Cancel</a>
          </div>
        </form>
      </section>`,
  );
}
