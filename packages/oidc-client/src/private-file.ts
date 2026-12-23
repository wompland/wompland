import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/** The JSON in a file, or undefined when there is no file or it does not hold JSON. */
export function readJson(file: string): unknown {
  if (!existsSync(file)) return undefined;
  const text = readFileSync(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Writes a file that only the womp's own user can read. Replaces it as a whole, so that a crash
 * leaves the old one or the new one.
 */
export function replaceJson(file: string, value: unknown): void {
  const next = `${file}.next`;
  writeFileSync(next, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(next, file);
}
