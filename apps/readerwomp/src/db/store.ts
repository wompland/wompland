import { Database } from '@wompland/sqlite';

import { AppPasswordRepository } from './app-passwords.ts';
import { FeedRepository } from './feeds.ts';
import { PostRepository } from './posts.ts';
import { MIGRATIONS } from './schema.ts';
import { SetupRepository } from './setups.ts';
import { SyncedPostRepository } from './synced-posts.ts';
import { SyncRepository } from './syncs.ts';

export class Store {
  readonly setups: SetupRepository;
  readonly syncs: SyncRepository;
  readonly feeds: FeedRepository;
  readonly syncedPosts: SyncedPostRepository;
  readonly posts: PostRepository;
  readonly appPasswords: AppPasswordRepository;
  private readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path, { migrations: MIGRATIONS });
    this.setups = new SetupRepository(this.db);
    this.syncs = new SyncRepository(this.db);
    this.feeds = new FeedRepository(this.db);
    this.syncedPosts = new SyncedPostRepository(this.db);
    this.posts = new PostRepository(this.db);
    this.appPasswords = new AppPasswordRepository(this.db);
  }

  /** Keeps everything `work` changes, or nothing when it throws. */
  transaction<T>(work: () => T): T {
    return this.db.transaction(work);
  }

  close(): void {
    this.db.close();
  }
}
