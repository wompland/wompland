import { hashOfPassword, hashOfToken, tokenFor } from './app-passwords.ts';
import type { Store } from './db/store.ts';
import type { PersonId } from './person.ts';
import type { Clock } from './time.ts';

/**
 * Why an app gets nothing:
 * - `unknown`: the password or token is wrong, or was revoked.
 * - `refused`: AuthWomp refuses the person's connection.
 * - `not-ready`: the person has not finished setup, or their feeds are not here yet. An app would
 *   take an empty answer for the truth and drop its feeds.
 */
export type AccessProblem = 'unknown' | 'refused' | 'not-ready';

export interface AppAccessDeps {
  store: Pick<Store, 'appPasswords' | 'setups' | 'syncs'>;
  /** Asks AuthWomp about the person's connection again, and does not take long. */
  askAgain: (person: PersonId) => Promise<void>;
  clock: Clock;
}

/**
 * Whether a person's apps may in. AuthWomp decides who may use ReaderWomp, and each sync finds that
 * out, because AuthWomp gives no token for someone who may not. While AuthWomp is away, its last
 * answer counts.
 */
export class AppAccess {
  private readonly deps: AppAccessDeps;

  constructor(deps: AppAccessDeps) {
    this.deps = deps;
  }

  /** The token for the password of an app that may in. */
  async signIn(password: string): Promise<{ token: string } | { problem: AccessProblem }> {
    const { store, askAgain, clock } = this.deps;
    const person = store.appPasswords.personWith('password', hashOfPassword(password), clock());
    if (person === undefined) return { problem: 'unknown' };
    // A sync tries a refused connection only once an hour. This is someone who waits for it.
    if (store.syncs.isRefused(person)) await askAgain(person);
    const problem = this.problemOf(person);
    return problem === undefined ? { token: tokenFor(password) } : { problem };
  }

  personWith(token: string): { person: PersonId } | { problem: AccessProblem } {
    const { store, clock } = this.deps;
    const person = store.appPasswords.personWith('token', hashOfToken(token), clock());
    if (person === undefined) return { problem: 'unknown' };
    const problem = this.problemOf(person);
    return problem === undefined ? { person } : { problem };
  }

  private problemOf(person: PersonId): AccessProblem | undefined {
    const { setups, syncs } = this.deps.store;
    if (syncs.isRefused(person)) return 'refused';
    const { listId, river } = setups.of(person);
    if (listId === undefined || river === undefined) return 'not-ready';
    return syncs.hasContents({ person, listId, riverId: river.id }) ? undefined : 'not-ready';
  }
}
