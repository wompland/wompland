/** Runs one piece of work at a time, in the order they came. */
export class Turns {
  #last: Promise<unknown> = Promise.resolve();

  take<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#last.then(work);
    this.#last = turn.catch(() => undefined);
    return turn;
  }
}

/** Turns for each name of its own, so that work for one never waits for another. */
export class TurnsByName<Name extends string> {
  readonly #turns = new Map<Name, Turns>();

  take<T>(name: Name, work: () => Promise<T>): Promise<T> {
    let turns = this.#turns.get(name);
    if (turns === undefined) this.#turns.set(name, (turns = new Turns()));
    return turns.take(work);
  }
}
