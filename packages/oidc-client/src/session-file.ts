import { log } from '@wompland/telemetry';
import { z } from 'zod';
import { readJson, replaceJson } from './private-file.ts';
import type { Session } from './session.ts';
import { sessionSchema } from './session.ts';

/** By the ID token in the cookie of each. */
const sessionsSchema = z.record(z.string(), sessionSchema);

/**
 * Keeps sessions over a restart of the womp, for a provider that replaces a refresh token each time
 * it is used. The one in the cookie is then worth nothing after the first check.
 */
export class SessionFile {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  /** None when there is no file, or one that cannot be used. People then sign in again. */
  read(): Map<string, Session> {
    const { data = {} } = sessionsSchema.safeParse(readJson(this.#file));
    return new Map(Object.entries(data));
  }

  /** A failure does not stop anyone, since the womp still has the sessions in memory. */
  write(sessions: Map<string, Session>): void {
    try {
      replaceJson(this.#file, Object.fromEntries(sessions));
    } catch (error) {
      log.error('Could not keep the sessions for after a restart', error);
    }
  }
}
