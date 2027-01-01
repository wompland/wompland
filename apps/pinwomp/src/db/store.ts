import { Database } from '@wompland/sqlite';

import { PinRepository } from './pins.ts';
import { MIGRATIONS } from './schema.ts';
import { fold } from './search.ts';
import { TagRepository } from './tags.ts';

export class Store {
  readonly pins: PinRepository;
  readonly tags: TagRepository;
  private readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path, { migrations: MIGRATIONS, textFunctions: { fold } });
    this.pins = new PinRepository(this.db);
    this.tags = new TagRepository(this.db);
  }

  /** Does all of `work` or none of it. Many changes are also much faster as one. */
  transaction<T>(work: () => T): T {
    return this.db.transaction(work);
  }

  close(): void {
    this.db.close();
  }
}
