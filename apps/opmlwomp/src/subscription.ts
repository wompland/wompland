import type { Subscription, Url } from '@wompland/domain';
import { z } from 'zod';

import { webUrl } from './web-url.ts';

/** A subscription with what its site says about itself. */
export interface Feed extends Subscription {
  description?: string;
}

export const MAX_TITLE_LENGTH = 300;

const MAX_DESCRIPTION_LENGTH = 2_000;

/** A title as a list keeps it: on one line and not too long. */
export function cleanTitle(title: string): string {
  return oneLine(title, MAX_TITLE_LENGTH);
}

/** The title that a document at `url` goes by when it may have none of its own. */
export function titleOrHost(title: string, url: Url): string {
  return cleanTitle(title) || new URL(url).hostname;
}

/** Text from outside on one line, cut to `maxLength`. */
export function oneLine(text: string, maxLength: number): string {
  return text.toWellFormed().replace(/\s+/g, ' ').trim().slice(0, maxLength).toWellFormed();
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
  description: z.string().catch(''),
});

/** Reads a feed from outside, such as a form or a file, or gives undefined when it names none. */
export function parseSubscription(value: unknown): Feed | undefined {
  const { success, data } = schema.safeParse(value);
  if (!success) return undefined;
  const { title, feedUrl, siteUrl } = data;
  const description = oneLine(data.description, MAX_DESCRIPTION_LENGTH);
  return {
    title: titleOrHost(title, feedUrl),
    feedUrl,
    ...(siteUrl !== undefined && { siteUrl }),
    ...(description !== '' && { description }),
  };
}
