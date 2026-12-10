export class NotFoundError extends Error {}

/** The request conflicts with stored state, such as a slug another pipe publishes. */
export class ConflictError extends Error {}
