import { html } from 'hono/html';
import type { Group } from '../core/access.ts';
import { GROUP_NAME_MAX } from '../core/access.ts';
import type { User } from '../core/account.ts';
import type { GroupId } from '../core/ids.ts';
import type { Html } from './layout.ts';
import { layout } from './layout.ts';
import { personAccessCard } from './people.ts';

export function groupsCard(groups: Group[]): Html {
  return html`<section class="card bg-base-100 border-base-300 border-2">
    <div class="card-body gap-4">
      <h2 class="text-h3 font-bold">Groups</h2>
      <p class="text-small text-base-content/70">
        Groups decide which apps people may use. New accounts join the default group.
      </p>
      <ul class="divide-base-300 divide-y-2">
        ${groups.map(
          (group) =>
            html`<li class="flex flex-wrap items-center justify-between gap-2 py-3">
              <a class="link font-semibold" href="/admin/groups/${group.id}">${group.name}</a>
              ${group.isDefault ? html`<span class="badge badge-neutral">Default</span>` : ''}
            </li>`,
        )}
      </ul>
      <form class="flex flex-wrap items-end gap-2" method="post" action="/admin/groups">
        ${groupNameInput('New group', '')}
        <button class="btn btn-sm btn-outline" type="submit">Add group</button>
      </form>
    </div>
  </section>`;
}

function groupNameInput(label: string, value: string): Html {
  return html`<label class="floating-label grow">
    <span>${label}</span>
    <input
      class="input input-bordered input-sm w-full"
      type="text"
      name="name"
      value="${value}"
      placeholder="${label}"
      maxlength="${GROUP_NAME_MAX}"
      required
    />
  </label>`;
}

export function groupPage(props: { user: User; group: Group }): Html {
  const { group } = props;
  return layout(
    { title: group.name, user: props.user },
    html`<a class="link text-small" href="/admin">Back to admin</a>
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="/admin/groups/${group.id}">
          <h1 class="text-h2 font-bold">${group.name}</h1>
          <div class="flex flex-wrap items-end gap-2">
            ${groupNameInput('Name', group.name)}
            <button class="btn btn-sm btn-outline" type="submit">Save name</button>
          </div>
        </form>
      </section>
      <section class="card bg-base-100 border-base-300 border-2">
        <div class="card-body gap-4">
          ${
            group.isDefault
              ? html`<p>
                  New accounts join this group. To delete it, make another group the default first.
                </p>`
              : html`<p class="text-small text-base-content/70">
                    Making this the default changes only which group new accounts join. Deleting it
                    takes away any access that people have only through it.
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <form method="post" action="/admin/groups/${group.id}/default">
                      <button class="btn btn-sm btn-outline" type="submit">
                        Make this the default
                      </button>
                    </form>
                    <form method="post" action="/admin/groups/${group.id}/delete">
                      <button class="btn btn-sm btn-error" type="submit">Delete this group</button>
                    </form>
                  </div>`
          }
        </div>
      </section>`,
  );
}

/** Which groups a person is in. */
export function userGroupsPage(props: {
  user: User;
  person: User;
  groups: Group[];
  memberOf: GroupId[];
}): Html {
  const { person } = props;
  return layout(
    { title: person.name, user: props.user },
    html`<a class="link text-small" href="/admin">Back to admin</a>
      <section class="card bg-base-100 border-base-300 border-2">
        <form class="card-body gap-4" method="post" action="/admin/users/${person.id}/groups">
          <h1 class="text-h2 font-bold">
            ${person.name}
            ${person.blockedAt === undefined ? '' : html`<span class="badge badge-warning align-middle">Blocked</span>`}
          </h1>
          <p class="text-small">Account id <code class="font-mono">${person.id}</code></p>
          ${
            person.isAdmin
              ? html`<p class="text-small text-base-content/70">
                  Admins may use every app, whatever their groups.
                </p>`
              : ''
          }
          <fieldset class="flex flex-col gap-2">
            <legend class="caps-label mb-1">Groups</legend>
            ${groupCheckboxes(props.groups, props.memberOf)}
          </fieldset>
          <p class="text-label text-base-content/70">
            Apps notice a change within 15 minutes, or at the person's next sign-in.
          </p>
          <div class="card-actions">
            <button class="btn btn-primary" type="submit">Save</button>
          </div>
        </form>
      </section>
      ${personAccessCard(props.user, person)}`,
  );
}

export function groupCheckboxes(groups: Group[], checked: GroupId[]): Html[] {
  return groups.map(
    (group) =>
      html`<label class="flex items-center gap-2">
        <input
          class="checkbox checkbox-sm"
          type="checkbox"
          name="groups"
          value="${group.id}"
          ${checked.includes(group.id) ? 'checked' : ''}
        />
        <span>${group.name}</span>
      </label>`,
  );
}
