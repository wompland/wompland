import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import type { ScheduledKey, SigningKeyState, SigningKeyStatus } from '../core/signing-key.ts';
import { KEY_OVERLAP_MS } from '../core/signing-key.ts';
import type { Html } from './layout.ts';
import { layout, minute, pageHeading, pageSection } from './layout.ts';

const STATE_LABELS: Record<SigningKeyState, string> = {
  next: 'Next',
  active: 'Signing',
  retiring: 'Retiring',
  retired: 'Retired',
};

type KeyStatus = SigningKeyStatus<ScheduledKey>;

export function keysSection(keys: KeyStatus[]): Html {
  const published = keys.filter(({ state }) => state !== 'retired').toReversed();
  const isRotating = published.some(({ state }) => state === 'next');
  return pageSection(
    { title: 'Signing keys', id: 'keys' },
    html`<p class="text-small text-(--muted)">
        AuthWomp signs tokens with a key, and Womps check them with its published half. AuthWomp
        replaces the key by itself once a year. A new one is published for a day before it signs.
      </p>
      <ul class="divide-base-content -my-3 divide-y-2">
        ${published.map(
          (key) =>
            html`<li class="flex flex-wrap items-center justify-between gap-2 py-3">
              <span class="flex min-w-0 flex-col">
                <code class="text-label font-mono break-all">${key.kid}</code>
                <span class="text-label text-(--muted)">${timing(key)}</span>
              </span>
              ${stateBadge(key.state)}
            </li>`,
        )}
      </ul>
      <div class="flex flex-wrap gap-2">
        ${
          isRotating
            ? ''
            : html`<form method="post" action="/admin/keys/rotate">
                <button class="btn btn-sm btn-outline" type="submit">Rotate signing key</button>
              </form>`
        }
        <a class="btn btn-sm btn-outline" href="/admin/keys/replace">Replace leaked key…</a>
      </div>`,
  );
}

function stateBadge(state: SigningKeyState): Html {
  const style = state === 'active' ? 'badge-primary' : 'badge-neutral';
  return html`<span class="badge ${style}">${STATE_LABELS[state]}</span>`;
}

function timing({ state, signsFrom, replacedAt }: KeyStatus): string {
  if (state === 'next') return `Signs from ${minute(signsFrom)}`;
  if (state === 'retiring' && replacedAt !== undefined) {
    return `Published until ${minute(replacedAt + KEY_OVERLAP_MS)}`;
  }
  return `Signs since ${minute(signsFrom)}`;
}

/** Asks before every key is thrown away, and says what to do next. */
export function replaceKeysPage(user: User): Html {
  return layout(
    { title: 'Replace the signing key', user, section: 'admin' },
    html`${pageHeading('Replace the signing key now?', { href: '/admin#keys', name: 'Admin' })}
      <form class="flex flex-col gap-4" method="post" action="/admin/keys/replace">
        <p>
          Do this when someone else may have the key. AuthWomp deletes every key it has and signs
          with a new one at once. People stay signed in. Calls between Womps may fail for a moment
          and are tried again.
        </p>
        <div class="alert alert-warning" role="status">
          <div>
            Womps can go on trusting the old key for up to an hour. Restart every Womp right after
            this to stop that at once.
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-error" type="submit">Replace the key</button>
          <a class="btn btn-ghost" href="/admin#keys">Cancel</a>
        </div>
      </form>`,
  );
}
