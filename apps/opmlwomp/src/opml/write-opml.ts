import type { OpmlSubscriptionList, Subscription } from '@wompland/domain';

export interface OpmlDates {
  created: Date;
  modified: Date;
}

/** An OPML 2.0 subscription list. `type` is "rss" whatever the feed's format, as the specification says. */
export function writeOpml(
  { title, subscriptions }: OpmlSubscriptionList,
  { created, modified }: OpmlDates,
): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>${escapeXml(title)}</title>
    <dateCreated>${created.toUTCString()}</dateCreated>
    <dateModified>${modified.toUTCString()}</dateModified>
    <docs>https://opml.org/spec2.opml</docs>
  </head>
  <body>
${subscriptions.map((subscription) => `    ${outline(subscription)}\n`).join('')}  </body>
</opml>
`;
}

function outline({ title, feedUrl, siteUrl }: Subscription): string {
  const attributes = {
    type: 'rss',
    text: title,
    title,
    xmlUrl: feedUrl,
    ...(siteUrl !== undefined && { htmlUrl: siteUrl }),
  };
  const written = Object.entries(attributes).map(
    ([name, value]) => `${name}="${escapeXml(value)}"`,
  );
  return `<outline ${written.join(' ')}/>`;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** XML has no way to write most control characters, so they are dropped. */
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\0-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g;

function escapeXml(text: string): string {
  return text
    .toWellFormed()
    .replace(NOT_XML, '')
    .replace(/[&<>"]/g, (character) => ESCAPES[character] ?? character);
}
