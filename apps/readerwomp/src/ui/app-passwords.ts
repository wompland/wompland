import { pageHeading } from '@wompland/pages';
import { html } from 'hono/html';

import type { AppPassword } from '../app-passwords.ts';
import type { Calendar } from './calendar.ts';
import { pageLayout, type Html } from './layout.ts';

export const MAX_NAME_LENGTH = 60;

/** What a person types into an app besides a password. */
export interface AppSignIn {
  serverUrl: string;
  username: string;
}

export interface AppsProps extends AppSignIn {
  passwords: AppPassword[];
  calendar: Calendar;
  /** Whether the last name that was sent cannot be used. */
  needsName: boolean;
}

/** The part of settings about apps such as NetNewsWire. */
export function apps({ passwords, calendar, needsName, ...signIn }: AppsProps): Html {
  return html`<section class="border-base-content mb-8 border-2 p-6" id="apps">
    <h2 class="text-h3 mb-3 font-bold">Apps</h2>
    <p class="mb-5">
      Read your feeds in NetNewsWire, or another app that works with FreshRSS. In NetNewsWire, add
      an account and choose <strong>FreshRSS</strong> under Self-hosted. It asks for these, and for
      an app password that you make here.
    </p>
    ${signInDetails(signIn)} ${passwords.length > 0 && passwordList(passwords, calendar)}
    ${newPasswordForm(needsName)}
    <h3 class="mt-8 mb-2 font-bold">Good to know</h3>
    <ul class="list-disc pl-6">
      <li>What you read or star in an app shows here too, and the other way around.</li>
      <li>
        When you delete a folder in NetNewsWire, its feeds leave your list in OpmlWomp as well.
      </li>
      <li>
        Feeds of a list that yours includes can only be changed there. NetNewsWire shows such a
        change until its next refresh, and does not say why it was not made.
      </li>
    </ul>
  </section>`;
}

/** Shows a password for the only time. */
export function newPasswordPage(
  { name, password }: { name: string; password: string },
  { serverUrl, username }: AppSignIn,
): Html {
  return pageLayout(
    'New app password',
    html`${pageHeading('New app password')}
      <p class="mb-6">
        This is the password for <strong>${name}</strong>. ReaderWomp shows it only now. Put it in
        the app before you leave this page. If you lose it, revoke it and make another one.
      </p>
      ${details([
        ['Password', password],
        ['Username', username],
        ['Server address', serverUrl],
      ])}
      <a class="btn btn-primary" href="/settings#apps">Done</a>`,
  );
}

function signInDetails({ serverUrl, username }: AppSignIn): Html {
  return details([
    ['Server address', serverUrl],
    ['Username', username],
  ]);
}

/** One click selects a value to copy it. */
function details(values: [label: string, value: string][]): Html {
  return html`<dl class="mb-6 grid gap-4">
    ${values.map(
      ([label, value]) =>
        html`<div>
          <dt class="caps-label mb-1">${label}</dt>
          <dd>
            <code class="bg-base-200 text-small block p-3 wrap-anywhere select-all">${value}</code>
          </dd>
        </div>`,
    )}
  </dl>`;
}

function passwordList(passwords: AppPassword[], calendar: Calendar): Html {
  return html`<h3 class="mb-2 font-bold">Your app passwords</h3>
    <ul class="border-base-content divide-base-content mb-6 divide-y-2 border-y-2">
      ${passwords.map(
        (password) =>
          html`<li class="flex items-center gap-4 py-3">
            <div class="min-w-0 flex-1">
              <p class="font-semibold" id="app-password-${password.id}">${password.name}</p>
              <p class="text-small text-(--muted)">
                Made ${moment(password.createdAt, calendar)}.
                ${
                  password.lastUsedAt === undefined
                    ? 'Not used yet.'
                    : html`Last used ${moment(password.lastUsedAt, calendar)}.`
                }
              </p>
            </div>
            <form method="post" action="/settings/app-passwords/${password.id}/revoke">
              <button
                class="link text-small py-1"
                type="submit"
                id="revoke-${password.id}"
                aria-labelledby="revoke-${password.id} app-password-${password.id}"
              >
                Revoke
              </button>
            </form>
          </li>`,
      )}
    </ul>`;
}

const moment = (date: Date, calendar: Calendar): Html =>
  html`<time datetime="${date.toISOString()}">${calendar.moment(date)}</time>`;

function newPasswordForm(needsName: boolean): Html {
  const invalid = html`aria-invalid="true" aria-describedby="app-name-error app-name-hint" autofocus`;
  return html`<form method="post" action="/settings/app-passwords">
    <div class="mb-5 flex flex-col gap-1">
      <label class="caps-label" for="app-name">Name of the app</label>
      <input
        class="input aria-invalid:border-error w-full"
        id="app-name"
        name="name"
        maxlength="${MAX_NAME_LENGTH}"
        autocomplete="off"
        required
        ${needsName ? invalid : html`aria-describedby="app-name-hint"`}
      />
      ${
        needsName
          ? html`<p class="text-small text-error font-semibold" id="app-name-error">
              Type a name of at most ${MAX_NAME_LENGTH} characters.
            </p>`
          : ''
      }
      <p class="text-label text-(--muted)" id="app-name-hint">
        Such as “NetNewsWire on my phone”. With one password for each device, you can revoke one and
        go on with the others.
      </p>
    </div>
    <button class="btn btn-primary" type="submit">Make an app password</button>
  </form>`;
}
