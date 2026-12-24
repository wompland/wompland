import { stripVTControlCharacters } from 'node:util';

const MAX_CHARACTERS = 64 * 1024;

/** The end of what a build printed, which says what went wrong. */
export class LogTail {
  #text = '';
  #isCut = false;

  add(text: string): void {
    this.#text += text;
    if (this.#text.length <= MAX_CHARACTERS) return;
    this.#text = this.#text.slice(-MAX_CHARACTERS);
    this.#isCut = true;
  }

  toString(): string {
    const text = stripVTControlCharacters(this.#text).trim();
    return this.#isCut ? `[…]\n${text}` : text;
  }
}
