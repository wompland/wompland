import { basename } from 'node:path';

/** Longer than any address before the path of a file. */
const MAX_START_LENGTH = 300;

export interface AddressChange {
  /** Where the site publishes the file, as its path is and not as an address is written. */
  path: string;
  /** The new name of the file, in the same folder. */
  name: string;
  /** Every host that the site answers at. The same path at another one is another file. */
  hosts: Set<string>;
}

/** Gives what puts the new name of a file into each address of it in a text. The rest stays as it is, to the byte. */
export function addressChanger({ path, name, hosts }: AddressChange): (text: string) => string {
  const before = basename(path);
  const folder = path.slice(0, -before.length);
  // Then it is the start of a longer name.
  const end = String.raw`(?![\p{L}\p{N}_%-]|\.[\p{L}\p{N}])`;
  const address = new RegExp(`(${writtenAs(folder)})${writtenAs(before)}${end}`, 'gu');
  return (text) =>
    text.replace(address, (match, writtenFolder: string, at: number) => {
      const start = text.slice(Math.max(0, at - MAX_START_LENGTH), at);
      return isOfSite(start, hosts) ? writtenFolder + encodeURIComponent(name) : match;
    });
}

/** Whether the site has what an address leads to, from what is before its path. */
function isOfSite(text: string, hosts: Set<string>): boolean {
  const [start = ''] = /[\w.~%:/@+\\-]*$/.exec(text) ?? [];
  if (/^(\.\.?(\/\.\.)*)?$/.test(start)) return true;
  const [, host] = /^(?:https?:)?\/\/([^/]+)$/i.exec(start) ?? [];
  return host !== undefined && hosts.has(host.toLowerCase());
}

/** Matches a path as it is, as `%20` or as `\(` in Markdown, one character at a time. */
function writtenAs(path: string): string {
  return [...path]
    .map((character) => {
      const plain = RegExp.escape(character);
      const bytes = [...Buffer.from(character)].map(encodedByte).join('');
      return /[!-/:-@[-`{-~]/.test(character)
        ? String.raw`(?:\\?${plain}|${bytes})`
        : `(?:${plain}|${bytes})`;
    })
    .join('');
}

const encodedByte = (byte: number) =>
  `%${byte.toString(16).padStart(2, '0')}`.replace(
    /[a-f]/g,
    (digit) => `[${digit}${digit.toUpperCase()}]`,
  );
