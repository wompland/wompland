import type { Url } from '@wompland/domain';
import { z } from 'zod';

/** An address that a page may link to, so never a script. */
export const webAddress = z.url({ protocol: /^https?$/ }).transform((url) => url as Url);

/** One that a feed supplied. Anything that is no web address counts as none, so it stops nothing. */
export const suppliedAddress = webAddress.nullable().catch(null);
