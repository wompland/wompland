import { Database } from './database.ts';
import { SetupRepository } from './setups.ts';

export class Store {
  readonly setups: SetupRepository;
  private readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.setups = new SetupRepository(this.db);
  }

  close(): void {
    this.db.close();
  }
}
