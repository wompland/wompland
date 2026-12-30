import { Database } from '@wompland/sqlite';
import { ListRepository } from './lists.ts';
import { MIGRATIONS } from './schema.ts';
import { UsernameRepository } from './usernames.ts';

export class Store {
  readonly lists: ListRepository;
  readonly usernames: UsernameRepository;
  private readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path, { migrations: MIGRATIONS });
    this.lists = new ListRepository(this.db);
    this.usernames = new UsernameRepository(this.db);
  }

  close(): void {
    this.db.close();
  }
}
