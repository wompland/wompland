import type { OpmlSubscriptionList, Subscription } from '@wompland/domain';
import { opmlSubscriptionListSchema } from './schemas.ts';
import { attribute, buildXml, childElement, childElements, childText, parseXml } from './xml.ts';
import type { XmlNode } from './xml.ts';

export function serializeOpml(list: OpmlSubscriptionList): string {
  return buildXml({
    opml: {
      '@_version': '2.0',
      head: { title: list.title },
      body: { outline: list.subscriptions.map(toOutline) },
    },
  });
}

function toOutline(subscription: Subscription): XmlNode {
  return {
    '@_type': 'rss',
    '@_text': subscription.title,
    '@_title': subscription.title,
    '@_xmlUrl': subscription.feedUrl,
    '@_htmlUrl': subscription.siteUrl,
  };
}

/** Reads every outline with an `xmlUrl`, at any depth, as one flat list. */
export function parseOpml(xml: string): OpmlSubscriptionList {
  const opml = childElement(parseXml(xml), 'opml');
  const outlines = childElements(childElement(opml, 'body'), 'outline');
  return opmlSubscriptionListSchema.parse({
    title: childText(childElement(opml, 'head'), 'title') ?? '',
    subscriptions: outlines.flatMap(subscriptionsIn),
  });
}

function subscriptionsIn(outline: XmlNode): unknown[] {
  const feedUrl = attribute(outline, 'xmlUrl');
  const own = feedUrl === undefined ? [] : [subscriptionFrom(outline, feedUrl)];
  return [...own, ...childElements(outline, 'outline').flatMap(subscriptionsIn)];
}

function subscriptionFrom(outline: XmlNode, feedUrl: string): unknown {
  const siteUrl = attribute(outline, 'htmlUrl');
  return {
    title: attribute(outline, 'title') ?? attribute(outline, 'text') ?? feedUrl,
    feedUrl,
    ...(siteUrl === undefined ? {} : { siteUrl }),
  };
}
