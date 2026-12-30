import { z } from 'zod';

import { queryOf, shownListAt, type ShownList } from '../list-address.ts';

export const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const moment = z.coerce
  .number()
  .int()
  .nonnegative()
  .max(8.64e15)
  .transform((ms) => new Date(ms));

export const addressOf = (shown: ShownList) => `/${queryOf(shown)}`;

/** The list that a form was sent from. Reading it first makes sure that nobody is sent elsewhere. */
export const shownListIn = (back: unknown): ShownList =>
  shownListAt(new URLSearchParams(typeof back === 'string' ? back : ''));
