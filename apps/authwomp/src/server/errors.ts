export class NotFoundError extends Error {}

/** A blocked person tried to sign in. Every way to sign in ends in Sessions.start, which throws this. */
export class AccountBlockedError extends Error {
  constructor() {
    super('This account is blocked.');
  }
}
