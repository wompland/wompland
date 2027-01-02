import { html } from 'hono/html';

import type { Webhook } from '../db/webhooks.ts';
import { githubNameOf, type Site } from '../site.ts';
import { disclosure } from './disclosure.ts';
import type { Html } from './layout.ts';
import { moment } from './moments.ts';

export interface ShownWebhook extends Webhook {
  /** Where GitHub sends its deliveries. */
  address: string;
}

/** How a push to GitHub updates the site by itself. */
export function webhookSection(site: Site, webhook: ShownWebhook | undefined): Html {
  return html`<section class="mt-10" id="webhook">
    <h2 class="text-h3 mb-3 font-bold">Updates by GitHub</h2>
    ${webhook === undefined ? offer(site) : existing(site, webhook)}
  </section>`;
}

function offer(site: Site): Html {
  return html`<p class="mb-4">
      With a webhook, GitHub tells SiteWomp about each push to the main branch. The push then goes
      live by itself, and nobody has to choose <b>Update</b>.
    </p>
    ${button(site, 'webhook', 'Make a webhook', 'btn-outline')}`;
}

function existing(site: Site, { address, secret, heardAt }: ShownWebhook): Html {
  const repository = githubNameOf(site);
  return html`<p class="mb-4">
      ${
        heardAt === undefined
          ? 'GitHub has not called yet. Add the webhook there, and each push to the main branch goes live by itself.'
          : `Each push to the main branch goes live by itself. GitHub last called on ${moment(heardAt)}.`
      }
    </p>
    ${disclosure(
      {
        title:
          heardAt === undefined ? 'Add the webhook on GitHub' : 'Address and secret for GitHub',
        isOpen: heardAt === undefined,
        style: 'mb-4',
      },
      html`<ol class="list-decimal space-y-4 pl-6">
        <li>
          <a class="link link-primary" href="https://github.com/${repository}/settings/hooks/new"
            >Open the new webhook of ${repository}</a
          >. GitHub can ask for your password.
        </li>
        <li>Copy this to <b>Payload URL</b>. ${copied(address)}</li>
        <li>Set <b>Content type</b> to <b>application/json</b>.</li>
        <li>
          Copy this to <b>Secret</b>. Whoever knows it can make SiteWomp update the site.
          ${copied(secret)}
        </li>
        <li>Leave the choice at <b>Just the push event</b>, and choose <b>Add webhook</b>.</li>
      </ol>`,
    )}
    <div class="mb-3 flex flex-wrap gap-3">
      ${button(site, 'webhook', 'Make a new secret', 'btn-sm btn-outline')}
      ${button(site, 'remove-webhook', 'Remove webhook', 'btn-sm btn-outline')}
    </div>
    <p class="text-small text-(--muted)">
      After a new secret, GitHub’s calls are refused until the webhook there has it too. If you
      remove the webhook here, delete it on GitHub as well.
    </p>`;
}

function copied(text: string): Html {
  return html`<pre class="bg-base-200 text-small mt-2 p-3 break-all whitespace-pre-wrap select-all">
${text}</pre>`;
}

function button(
  { name }: Site,
  action: 'webhook' | 'remove-webhook',
  label: string,
  style: string,
): Html {
  return html`<form method="post" action="/sites/${name}/${action}">
    <button class="btn border-base-content ${style}" type="submit">${label}</button>
  </form>`;
}
