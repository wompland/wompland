import type { OpmlSubscriptionList, Subscription } from '@wompland/domain';
import { opmlSubscriptionListSchema } from './schemas.ts';
import { attribute, buildXml, childElement, childElements, childText, parseXml } from './xml.ts';
import type { XmlNode } from './xml.ts';

/** `pleaseNotifyUrl` is where readers ask an rssCloud server to tell them when the list changes. */
export function serializeOpml(list: OpmlSubscriptionList, pleaseNotifyUrl?: string): string {
  return buildXml({
    opml: {
      '@_version': '2.0',
      ...(pleaseNotifyUrl !== undefined && { '@_xmlns:source': 'https://source.scripting.com/' }),
      head: { title: list.title, 'source:cloud': pleaseNotifyUrl },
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
