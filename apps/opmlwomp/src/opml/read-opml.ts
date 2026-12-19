import type { OpmlSubscriptionList, Subscription } from '@wompland/domain';

import { parseSubscription } from '../subscription.ts';
import { attribute, child, children, childText, parseXml } from '../xml.ts';

export class NotOpmlError extends Error {}

/**
 * Every feed in an OPML document, at any depth, as one flat list. An outline whose
 * feed address is not a web address is left out. Throws a `NotOpmlError` for any
 * other kind of document.
 */
export function readOpml(text: string): OpmlSubscriptionList {
  const opml = child(parsed(text), 'opml');
  if (opml === undefined) throw new NotOpmlError('The document has no <opml> element.');
  return {
    title: childText(child(opml, 'head'), 'title') ?? '',
    subscriptions: children(child(opml, 'body'), 'outline').flatMap(subscriptionsIn),
  };
}

function parsed(text: string): unknown {
  try {
    return parseXml(text);
  } catch (error) {
    throw new NotOpmlError('The document is not XML.', { cause: error });
  }
}

function subscriptionsIn(outline: unknown): Subscription[] {
  const own = parseSubscription({
    title: attribute(outline, 'title') ?? attribute(outline, 'text') ?? '',
    feedUrl: attribute(outline, 'xmlUrl'),
    siteUrl: attribute(outline, 'htmlUrl'),
  });
  return [...(own ? [own] : []), ...children(outline, 'outline').flatMap(subscriptionsIn)];
}
