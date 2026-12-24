declare const filePath: unique symbol;
/** The path of a file from the root of a site, such as `story/index.md`. It cannot lead out of the site. */
export type FilePath = string & { [filePath]: true };

const MAX_LENGTH = 500;
const CONTROL_CHARACTER = /\p{Cc}/u;
/** Git's own folder could make git run a program, and npm replaces everything in the other one. */
const CLOSED = ['.git', 'node_modules'];

export function parseFilePath(text: string): FilePath | undefined {
  if (text.length > MAX_LENGTH || CONTROL_CHARACTER.test(text)) return undefined;
  const isUsable = text
    .split('/')
    .every((part) => !['', '.', '..', ...CLOSED].includes(part.toLowerCase()));
  return isUsable ? (text as FilePath) : undefined;
}
