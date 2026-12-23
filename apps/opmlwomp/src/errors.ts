/** What a person asked for by id is not in a list of theirs, or is not one. */
export class NotFoundError extends Error {
  readonly what: 'list' | 'feed' | 'folder' | 'include';

  constructor(what: NotFoundError['what'], id: string) {
    super(`No ${what} with id ${id}`);
    this.what = what;
  }
}

/** The request conflicts with stored state, such as a slug the person already uses. */
export class ConflictError extends Error {}
