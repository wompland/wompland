import { Database } from '@wompland/sqlite';
import type { SQLInputValue } from 'node:sqlite';

import { decodedFeedUrl, decodedLink } from '../parse/decoded-url.ts';
import { storedMarkup } from '../parse/html.ts';
import { MIGRATIONS } from './schema.ts';

export function openDatabase(path: string): Database {
  return new Database(path, {
    migrations: MIGRATIONS,
    textFunctions: {
      stored_markup: storedMarkup,
      decoded_link: decodedLink,
      decoded_feed_url: decodedFeedUrl,
    },
  });
}

export const nullableString = (value: SQLInputValue | undefined): string | null =>
  value === null || value === undefined ? null : (value as string);
