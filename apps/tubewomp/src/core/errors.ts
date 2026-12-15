export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** undici reports "fetch failed" and keeps the reason, such as ENOTFOUND, in `cause`. */
export function rootCause(error: unknown): string {
  if (error instanceof Error && error.cause !== undefined) return rootCause(error.cause);
  return errorMessage(error);
}
