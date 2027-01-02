import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { Html } from './layout.ts';
import { layout, pageHeading, pageSection } from './layout.ts';

/** Blocking and deleting a person, on their admin page. */
export function personAccessSection(self: User, person: User): Html {
  return pageSection(
    { title: 'Access' },
    person.id === self.id ? ownAccountNote() : personActions(person),
  );
}

function ownAccountNote(): Html {
  return html`<p class="text-small text-(--muted)">
    This is your account. Another admin can block or delete it.
  </p>`;
}

function personActions(person: User): Html {
  return html`${person.blockedAt === undefined ? blockForm(person) : unblockForm(person)}
    <div class="flex flex-col gap-2">
      <p class="text-small text-(--muted)">
        Deleting removes the account for good. If they sign in again, they get a new, empty account.
      </p>
      <div>
        <a class="btn btn-sm btn-outline" href="/admin/users/${person.id}/delete"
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
    <p class="text-small text-(--muted)">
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
      <div>Blocked on ${person.blockedAt?.slice(0, 10)}. They cannot sign in.</div>
    </div>
    <form method="post" action="/admin/users/${person.id}/unblock">
      <button class="btn btn-sm btn-primary" type="submit">Unblock</button>
    </form>`;
}

/** Asks before an account is deleted, and says what deleting leaves behind. */
export function deletePersonPage(props: { user: User; person: User }): Html {
  const { person } = props;
  return layout(
    { title: `Delete ${person.name}`, user: props.user, section: 'admin' },
    html`${pageHeading(`Delete ${person.name}?`, { href: `/admin/users/${person.id}`, name: person.name })}
      <form class="flex flex-col gap-4" method="post" action="/admin/users/${person.id}/delete">
        <p>
          This deletes ${person.name}'s WompLand account: their sign-ins, passkeys, sessions, app
          tokens and group memberships. Apps and email templates they created stay, and are credited
          to you. This cannot be undone.
        </p>
        <div class="alert alert-warning" role="status">
          <div>
            Data in other Womps, such as TubeWomp pipes and RiverWomp rivers, is not removed. It
            stays tied to the old account id <code class="font-mono">${person.id}</code>, which no
            new account will get.
          </div>
        </div>
        ${
          person.blockedAt === undefined
            ? html`<p class="text-small text-(--muted)">
                To keep someone out, block them instead. A deleted person can sign up again.
              </p>`
            : ''
        }
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-error" type="submit">Delete account</button>
          <a class="btn btn-ghost" href="/admin/users/${person.id}">Cancel</a>
        </div>
      </form>`,
  );
}
