import type { Subscription, Url } from '@wompland/domain';
import { z } from 'zod';

import { webUrl } from './web-url.ts';

export const MAX_TITLE_LENGTH = 300;

/** A title as a list keeps it: on one line and not too long. */
export function cleanTitle(title: string): string {
  return title.toWellFormed().replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH).toWellFormed();
}

const url = z.string().transform((text, context): Url => {
  const parsed = webUrl(text);
  if (parsed === undefined) context.addIssue({ code: 'custom', message: 'Not a web address' });
  return parsed ?? ('' as Url);
});

const schema = z.object({
  title: z.string(),
  feedUrl: url,
  siteUrl: url.optional().catch(undefined),
});

/** Reads a subscription from outside, such as a form or a file, or gives undefined when it names no feed. */
export function parseSubscription(value: unknown): Subscription | undefined {
  const { success, data } = schema.safeParse(value);
  if (!success) return undefined;
  const { title, feedUrl, siteUrl } = data;
  return {
    title: cleanTitle(title) || new URL(feedUrl).hostname,
    feedUrl,
    ...(siteUrl !== undefined && { siteUrl }),
  };
}
