import type { Pin } from './pin.ts';

/** The person has no such pin where it was looked for. */
export class NoSuchPinError extends Error {
  constructor(id: string) {
    super(`There is no pin ${id}.`);
  }
}

/** The person saved the address before. */
export class AlreadyPinnedError extends Error {
  readonly pin: Pin;

  constructor(pin: Pin) {
    super('You already saved this address.');
    this.pin = pin;
  }
}

/** Tags cannot be changed as asked. The message says why, in words for the person. */
export class TagProblem extends Error {
  /** Which of the tags in the request it is about. */
  readonly about: 'sources' | 'target';

  constructor(about: 'sources' | 'target', message: string) {
    super(message);
    this.about = about;
  }
}
