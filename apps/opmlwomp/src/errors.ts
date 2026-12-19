export class NotFoundError extends Error {}

/** The request conflicts with stored state, such as a slug the person already uses. */
export class ConflictError extends Error {}
