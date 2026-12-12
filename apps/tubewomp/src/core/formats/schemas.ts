import type {
  AtomFeed,
  FeedItem,
  HtmlDocument,
  MarkdownDocument,
  OpmlSubscriptionList,
  Rss2Feed,
  Subscription,
  TextDocument,
  Url,
  XmlDocument,
} from '@wompland/domain';
import { z } from 'zod';

export const urlSchema: z.ZodType<Url, string> = z
  .url({ protocol: /^https?$/ })
  .transform((url) => url as Url);

export const htmlDocumentSchema: z.ZodType<HtmlDocument> = z.object({
  url: urlSchema,
  html: z.string(),
});

export const markdownDocumentSchema: z.ZodType<MarkdownDocument> = z.object({
  url: urlSchema.exactOptional(),
  markdown: z.string(),
});

export const textDocumentSchema: z.ZodType<TextDocument> = z.object({
  url: urlSchema.exactOptional(),
  text: z.string(),
});

export const xmlDocumentSchema: z.ZodType<XmlDocument> = z.object({
  url: urlSchema.exactOptional(),
  xml: z.string(),
});

const feedItemSchema: z.ZodType<FeedItem> = z.object({
  title: z.string().exactOptional(),
  link: urlSchema.exactOptional(),
  id: z.string().exactOptional(),
  summary: z.string().exactOptional(),
  published: z.string().exactOptional(),
});

export const rss2FeedSchema: z.ZodType<Rss2Feed> = z.object({
  title: z.string(),
  link: urlSchema,
  description: z.string(),
  items: z.array(feedItemSchema),
});

export const atomFeedSchema: z.ZodType<AtomFeed> = z.object({
  title: z.string(),
  id: z.string(),
  link: urlSchema.exactOptional(),
  updated: z.string(),
  items: z.array(feedItemSchema),
});

export const subscriptionSchema: z.ZodType<Subscription> = z.object({
  title: z.string(),
  feedUrl: urlSchema,
  siteUrl: urlSchema.exactOptional(),
});

export const opmlSubscriptionListSchema: z.ZodType<OpmlSubscriptionList> = z.object({
  title: z.string(),
  subscriptions: z.array(subscriptionSchema),
});
