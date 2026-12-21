import type { Feed } from '../subscription.ts';
import type { OpmlFolder, OpmlInclude, OpmlList } from './opml-list.ts';

export interface OpmlDetails {
  created: Date;
  modified: Date;
  /** Where readers ask an rssCloud server to tell them when the list changes. */
  pleaseNotifyUrl?: string | undefined;
}

/** An OPML 2.0 subscription list, with folders written the way FreshRSS writes its categories. */
export function writeOpml(
  { title, subscriptions, includes, folders }: OpmlList,
  { created, modified, pleaseNotifyUrl }: OpmlDetails,
): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0" xmlns:source="https://source.scripting.com/">
  <head>
    <title>${escapeXml(title)}</title>
    <dateCreated>${created.toUTCString()}</dateCreated>
    <dateModified>${modified.toUTCString()}</dateModified>
    <docs>https://opml.org/spec2.opml</docs>${cloudElement(pleaseNotifyUrl)}
  </head>
  <body>
${subscriptions.map((feed) => feedOutline(feed, '    ')).join('')}${includes.map(includeOutline).join('')}${folders.map(folderOutline).join('')}  </body>
</opml>
`;
}

function cloudElement(pleaseNotifyUrl: string | undefined): string {
  if (pleaseNotifyUrl === undefined) return '';
  return `\n    <source:cloud>${escapeXml(pleaseNotifyUrl)}</source:cloud>`;
}

function includeOutline({ title, url }: OpmlInclude): string {
  return `    <outline ${written({ type: 'include', text: title, title, url })}/>\n`;
}

function folderOutline({ title, subscriptions }: OpmlFolder): string {
  const attributes = written({ text: title, title });
  const feeds = subscriptions.map((feed) => feedOutline(feed, '      ')).join('');
  return `    <outline ${attributes}>\n${feeds}    </outline>\n`;
}

/** `type` is "rss" whatever the feed's format, as the specification says. */
function feedOutline({ title, feedUrl, siteUrl, description }: Feed, indent: string): string {
  const attributes = written({
    type: 'rss',
    text: title,
    title,
    xmlUrl: feedUrl,
    htmlUrl: siteUrl,
    description,
  });
  return `${indent}<outline ${attributes}/>\n`;
}

/** Leaves out the attributes that have no value. */
function written(attributes: Record<string, string | undefined>): string {
  return Object.entries(attributes)
    .flatMap(([name, value]) => (value === undefined ? [] : `${name}="${escapeXml(value)}"`))
    .join(' ');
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
