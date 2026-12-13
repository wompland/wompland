import { ConflictError, NotFoundError } from '../errors.ts';
import { ownerId, type OwnerId } from '../owner.ts';
import type { RiverDraft } from '../river-draft.ts';
import type { IsoDate } from '../types.ts';
import { nullableString, type Database, type Row } from './database.ts';

/** One OPML list that one person follows, under a slug of their own. */
export interface River extends RiverDraft {
  id: string;
  owner: OwnerId;
  createdAt: IsoDate;
}

/** Who follows which OPML list. The `lists` table the poller reads is derived from it. */
export class RiverRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** The person's rivers, oldest first. */
  listFor(owner: OwnerId): River[] {
    return this.db
      .all('SELECT * FROM rivers WHERE owner = ? ORDER BY created_at, rowid', owner)
      .map(toRiver);
  }

  /** The river, if `owner` owns it. Someone else's is not found, so its id reveals nothing. */
  getOwned(owner: OwnerId, id: string): River {
    const row = this.db.get('SELECT * FROM rivers WHERE id = ? AND owner = ?', id, owner);
    if (!row) throw new NotFoundError(`No river with id ${id}`);
    return toRiver(row);
  }

  findBySlug(owner: OwnerId, slug: string): River | undefined {
    const row = this.db.get('SELECT * FROM rivers WHERE owner = ? AND slug = ?', owner, slug);
    return row && toRiver(row);
  }

  create(owner: OwnerId, draft: RiverDraft): River {
    this.assertSlugFree(owner, draft.slug);
    const river = {
      id: crypto.randomUUID(),
      owner,
      ...draft,
      createdAt: new Date().toISOString(),
    };
    this.db.run(
      `INSERT INTO rivers (id, owner, slug, opml_url, title, description, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      river.id,
      river.owner,
      river.slug,
      river.opmlUrl,
      river.title,
      river.description,
      river.createdAt,
    );
    return river;
  }

  update(owner: OwnerId, id: string, draft: RiverDraft): void {
    const river = this.getOwned(owner, id);
    if (draft.slug !== river.slug) this.assertSlugFree(owner, draft.slug);
    this.db.run(
      'UPDATE rivers SET slug = ?, opml_url = ?, title = ?, description = ? WHERE id = ?',
      draft.slug,
      draft.opmlUrl,
      draft.title,
      draft.description,
      id,
    );
  }

  delete(owner: OwnerId, id: string): void {
    this.getOwned(owner, id);
    this.db.run('DELETE FROM rivers WHERE id = ?', id);
  }

  /** Every OPML list that at least one river names, once each. */
  opmlUrls(): string[] {
    return this.db
      .all('SELECT DISTINCT opml_url FROM rivers ORDER BY opml_url')
      .map((row) => row.opml_url as string);
  }

  /** Each person's slugs are their own, since a river's address carries its owner. */
  private assertSlugFree(owner: OwnerId, slug: string): void {
    if (this.findBySlug(owner, slug)) {
      throw new ConflictError(`You already have a river with the slug "${slug}".`);
    }
  }
}

function toRiver(row: Row): River {
  return {
    id: row.id as string,
    owner: ownerId(row.owner as string),
    slug: row.slug as string,
    opmlUrl: row.opml_url as string,
    title: nullableString(row.title),
    description: nullableString(row.description),
    createdAt: row.created_at as string,
  };
}
