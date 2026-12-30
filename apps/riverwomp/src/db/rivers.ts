import type { Database, Row } from '@wompland/sqlite';

import { ConflictError, NotFoundError } from '../errors.ts';
import { ownerId, type OwnerId } from '../owner.ts';
import type { RiverDraft } from '../river-draft.ts';
import type { IsoDate } from '../types.ts';
import { nullableString } from './database.ts';
import type { PrivateListRepository } from './private-lists.ts';

/** One OPML list that one person follows, under a slug of their own. */
export interface River extends RiverDraft {
  id: string;
  owner: OwnerId;
  createdAt: IsoDate;
  /** The client id of the womp that made it for them, or null when they made it here. */
  madeBy: string | null;
}

/**
 * Who follows which OPML list. The `lists` table the poller reads is derived from it.
 * Private rivers are in a table of their own, which older versions do not know. Everything
 * that shows a river to someone asks `VisibilityRepository` first.
 *
 * A river of the owner's own private list is always private: the list is for them alone.
 */
export class RiverRepository {
  private readonly db: Database;
  private readonly privateLists: PrivateListRepository;

  constructor(db: Database, privateLists: PrivateListRepository) {
    this.db = db;
    this.privateLists = privateLists;
  }

  /** The person's rivers, private ones included, oldest first. */
  listFor(owner: OwnerId): River[] {
    return this.db
      .all(
        'SELECT * FROM all_rivers WHERE owner = ? ORDER BY created_at, is_private, position',
        owner,
      )
      .map(toRiver);
  }

  /** The river, if `owner` owns it. Someone else's is not found, so its id reveals nothing. */
  getOwned(owner: OwnerId, id: string): River {
    const row = this.db.get('SELECT * FROM all_rivers WHERE id = ? AND owner = ?', id, owner);
    if (!row) throw new NotFoundError(`No river with id ${id}`);
    return toRiver(row);
  }

  /**
   * The river at an address. An older version could make a public one with the slug of a
   * private one it did not know, and then the public one has the address.
   */
  findBySlug(owner: OwnerId, slug: string): River | undefined {
    const row = this.db.get(
      'SELECT * FROM all_rivers WHERE owner = ? AND slug = ? ORDER BY is_private LIMIT 1',
      owner,
      slug,
    );
    return row && toRiver(row);
  }

  create(owner: OwnerId, asked: RiverDraft, madeBy: string | null = null): River {
    const draft = this.fittingList(owner, asked);
    this.assertSlugFree(owner, draft.slug);
    const createdAt = new Date().toISOString();
    const river = { id: crypto.randomUUID(), owner, ...draft, createdAt, madeBy };
    this.insert(river);
    return river;
  }

  /** A river that now names another list is the person's own, whichever womp made it. */
  update(owner: OwnerId, id: string, asked: RiverDraft): void {
    const draft = this.fittingList(owner, asked);
    const river = this.getOwned(owner, id);
    if (draft.slug !== river.slug || draft.isPrivate !== river.isPrivate) {
      this.assertSlugFree(owner, draft.slug, id);
    }
    const madeBy = draft.opmlUrl === river.opmlUrl ? river.madeBy : null;
    this.db.transaction(() => {
      this.remove(river);
      this.insert({ ...river, ...draft, madeBy });
    });
  }

  /**
   * Makes the person's public rivers of a list private. One whose slug a private river has too,
   * which only an older version could make, stays as it is and shows nothing of the list.
   */
  makePrivate(owner: OwnerId, opmlUrl: string): void {
    for (const river of this.listFor(owner)) {
      if (river.isPrivate || river.opmlUrl !== opmlUrl) continue;
      const hasSlug = 'SELECT 1 FROM private_rivers WHERE owner = ? AND slug = ?';
      if (this.db.get(hasSlug, owner, river.slug)) continue;
      this.remove(river);
      this.insert({ ...river, isPrivate: true });
    }
  }

  delete(owner: OwnerId, id: string): void {
    this.remove(this.getOwned(owner, id));
  }

  /** Every OPML list that at least one river names, once each. */
  opmlUrls(): string[] {
    return this.db
      .all('SELECT DISTINCT opml_url FROM all_rivers ORDER BY opml_url')
      .map((row) => row.opml_url as string);
  }

  private fittingList(owner: OwnerId, draft: RiverDraft): RiverDraft {
    const isPrivate = draft.isPrivate || this.privateLists.isReadFor(owner, draft.opmlUrl);
    return { ...draft, isPrivate };
  }

  private insert(river: River): void {
    this.db.run(
      `INSERT INTO ${tableOf(river)}
         (id, owner, slug, opml_url, title, description, created_at, made_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      river.id,
      river.owner,
      river.slug,
      river.opmlUrl,
      river.title,
      river.description,
      river.createdAt,
      river.madeBy,
    );
  }

  private remove(river: River): void {
    this.db.run(`DELETE FROM ${tableOf(river)} WHERE id = ?`, river.id);
  }

  /** Each person's slugs are their own, since a river's address carries its owner. */
  private assertSlugFree(owner: OwnerId, slug: string, exceptId = ''): void {
    const taken = this.db.get(
      'SELECT 1 FROM all_rivers WHERE owner = ? AND slug = ? AND id <> ?',
      owner,
      slug,
      exceptId,
    );
    if (taken) throw new ConflictError(`You already have a river with the slug "${slug}".`);
  }
}

const tableOf = ({ isPrivate }: River) => (isPrivate ? 'private_rivers' : 'rivers');

function toRiver(row: Row): River {
  return {
    id: row.id as string,
    owner: ownerId(row.owner as string),
    slug: row.slug as string,
    opmlUrl: row.opml_url as string,
    title: nullableString(row.title),
    description: nullableString(row.description),
    isPrivate: row.is_private === 1,
    createdAt: row.created_at as string,
    madeBy: nullableString(row.made_by),
  };
}
