import { html } from 'hono/html';

import type { Site } from '../site.ts';
import { field } from './field.ts';
import type { Html } from './layout.ts';
import type { SitePageProps } from './site.ts';

export interface NewDomain {
  typed: string;
  error: string;
}

/** Where visitors find the site, and how to give it a domain. */
export function addresses(props: SitePageProps): Html {
  const { site, ownAddress, domains, newDomain } = props;
  const ownHost = new URL(ownAddress).host;
  const hasMain = domains.some(({ isMain }) => isMain);
  return html`<section class="mt-10" id="addresses">
    <h2 class="text-h3 mb-3 font-bold">Addresses</h2>
    <ul class="border-base-content mb-3 border-t-2">
      ${row(ownHost, hasMain ? domainButton(site, 'main-domain', '', ownHost) : html`<b>Main</b>`)}
      ${domains.map(({ domain, isMain }) =>
        row(
          domain,
          html`${isMain ? html`<b>Main</b>` : domainButton(site, 'main-domain', domain, domain)}
          ${domainButton(site, 'remove-domain', domain, domain)}`,
        ),
      )}
    </ul>
    <p class="text-small mb-6 text-(--muted)">
      The other addresses lead to the main one. At the provider of a domain, a subdomain such as www
      gets a CNAME record to ${ownHost}. A bare domain gets an A record with the same IP address as
      ${ownHost}.
    </p>
    <form method="post" action="/sites/${site.name}/domains">
      ${field({
        id: 'domain',
        label: 'Domain',
        value: newDomain?.typed ?? '',
        hint: 'Such as www.example.com.',
        error: newDomain?.error,
      })}
      <button class="btn btn-outline border-base-content" type="submit">Add domain</button>
    </form>
  </section>`;
}

function row(host: string, actions: Html): Html {
  return html`<li
    class="border-base-content flex flex-wrap items-center justify-between gap-3 border-b-2 py-3"
  >
    <span>${host}</span>
    <span class="flex flex-wrap items-center gap-3">${actions}</span>
  </li>`;
}

const LABELS = { 'main-domain': 'Make main', 'remove-domain': 'Remove' };

/** `domain` is empty for the address that the site always has. */
function domainButton(
  { name }: Site,
  action: keyof typeof LABELS,
  domain: string,
  shownName: string,
): Html {
  return html`<form method="post" action="/sites/${name}/${action}">
    <input type="hidden" name="domain" value="${domain}" />
    <button class="btn btn-sm btn-outline border-base-content" type="submit">
      ${LABELS[action]}<span class="sr-only"> ${shownName}</span>
    </button>
  </form>`;
}
