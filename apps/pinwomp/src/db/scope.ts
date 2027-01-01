import type { OwnerId } from '../owner.ts';
import type { Shelf } from '../pin.ts';

/** Whose pins a question is about, and on which shelf. Without a shelf, on both. */
export interface PinScope {
  owner: OwnerId;
  shelf?: Shelf;
}

export interface Condition {
  sql: string;
  params: (string | number)[];
}

/** Keeps a query to the pins in scope. Every query of pins and tags goes through it. */
export function inScope({ owner, shelf }: PinScope): Condition {
  if (shelf === undefined) return { sql: 'pins.owner = ?', params: [owner] };
  return {
    sql: 'pins.owner = ? AND pins.private = ?',
    params: [owner, shelf === 'private' ? 1 : 0],
  };
}

export function allOf(conditions: Condition[]): Condition {
  return {
    sql: conditions.map(({ sql }) => `(${sql})`).join(' AND '),
    params: conditions.flatMap(({ params }) => params),
  };
}
