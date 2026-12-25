import { isDeepStrictEqual } from 'node:util';
import {
  isMap,
  isScalar,
  parseDocument,
  stringify,
  visit,
  type Document,
  type Node,
  type Scalar,
} from 'yaml';

import { SiteProblem } from '../site-problem.ts';

/** Reading more takes long enough to keep others waiting. */
const MAX_FRONT_MATTER_CHARACTERS = 16 * 1024;

/** What the front matter of a file says. */
export type FrontMatter = Record<string, unknown>;

export interface EntryContent {
  data: FrontMatter;
  /** The Markdown, without the empty lines around it. Its lines end in `\n`. */
  body: string;
}

/** What a person changes. */
export interface EntryChange {
  /** The new value of each name. Undefined takes the name away. */
  data: FrontMatter;
  body: string;
}

/** A Markdown file in the parts that change separately. Together they are the file again. */
interface Parts {
  /** The line before the front matter. Empty when there is none. */
  opening: string;
  frontMatter: string;
  /** The line after the front matter, and the empty lines before the body. */
  closing: string;
  body: string;
  /** The empty lines after the body. */
  ending: string;
}

export function readEntry(text: string): EntryContent {
  const { frontMatter, body } = partsOf(text);
  return { data: valuesOf(frontMatter), body: withLineBreaks(body, '\n') };
}

/** Gives `text` with a change. Everything else in it stays as it is, to the byte. */
export function writeEntry(text: string, change: EntryChange): string {
  const lineBreak = text.includes('\r\n') ? '\r\n' : '\n';
  const parts = partsOf(text);
  for (const [name, value] of Object.entries(change.data)) {
    parts.frontMatter = withValue(parts.frontMatter, name, value, lineBreak);
  }
  if (parts.opening === '' && parts.frontMatter !== '') {
    parts.opening = `---${lineBreak}`;
    parts.closing = `---${lineBreak}${lineBreak}`;
  }
  const { body } = splitBody(withLineBreaks(change.body, lineBreak));
  if (body !== withLineBreaks(parts.body, lineBreak)) {
    parts.body = body;
    if (parts.closing !== '' && !parts.closing.endsWith('\n')) parts.closing += lineBreak;
    parts.ending ||= lineBreak;
  }
  // Without front matter above it, a line at the start of the text would open one.
  if (parts.opening === '' && parts.body.startsWith('---')) {
    parts.opening = `---${lineBreak}`;
    parts.closing = `---${lineBreak}${lineBreak}`;
  }
  const { opening, frontMatter, closing, ending } = parts;
  return opening + frontMatter + closing + parts.body + ending;
}

/** Finds the front matter between two lines of `---`, where Eleventy finds it. */
function partsOf(text: string): Parts {
  const [opening] = /^\uFEFF?---(?!-)[^\n]*(\n|$)/.exec(text) ?? [];
  if (opening === undefined) {
    const { leading, ...rest } = splitBody(text);
    return { opening: '', frontMatter: '', closing: leading, ...rest };
  }
  if (opening.trim() !== '---') {
    throw new SiteProblem(
      'The lines at the top of its file are not YAML, so it cannot be changed here.',
    );
  }
  const rest = text.slice(opening.length);
  const end = /(?<![^\n])---[^\n]*(\n|$)/.exec(rest);
  if (end === null)
    throw new SiteProblem('The lines at the top of its file have no --- below them.');
  const { leading, ...others } = splitBody(rest.slice(end.index + end[0].length));
  const frontMatter = rest.slice(0, end.index);
  return { opening, frontMatter, closing: end[0] + leading, ...others };
}

function splitBody(text: string): { leading: string; body: string; ending: string } {
  const [leading = ''] = /^(?:[ \t]*(?:\r\n?|\n))*/.exec(text) ?? [];
  const body = text.slice(leading.length).trimEnd();
  return { leading, body, ending: text.slice(leading.length + body.length) };
}

/** Browsers send `\r\n`, and most files have `\n`. */
function withLineBreaks(text: string, lineBreak: string): string {
  return text.replace(/\r\n?|\n/g, lineBreak);
}

function documentIn(frontMatter: string) {
  try {
    return parseDocument(frontMatter);
  } catch (error) {
    // The parser calls itself for each value inside another one.
    if (!(error instanceof RangeError)) throw error;
    throw new SiteProblem('The lines at the top of its file have too many values in each other.');
  }
}

function parse(frontMatter: string): Document {
  if (frontMatter.length > MAX_FRONT_MATTER_CHARACTERS) {
    throw new SiteProblem('The lines at the top of its file are too long to change here.');
  }
  const document = documentIn(frontMatter);
  const [error] = document.errors;
  if (error !== undefined)
    throw new SiteProblem(`The lines at the top of its file have a mistake. ${error.message}`);
  if (document.contents !== null && !isMap(document.contents)) {
    throw new SiteProblem('The lines at the top of its file are not names and values.');
  }
  return document;
}

/** Where a value and its name are in the front matter. */
interface Place {
  /** From the name on. */
  from: number;
  /** Up to the next name, or the end. */
  to: number;
  /** Only for a value of one line or text. */
  scalar?: { start: number; end: number } | undefined;
}

function placeOf(document: Document, name: string): Place | undefined {
  if (!isMap(document.contents)) return undefined;
  const pair = document.contents.items.find(({ key }) => isScalar(key) && key.value === name);
  if (pair === undefined) return undefined;
  const { key, value } = pair as { key: Scalar; value: Node | null };
  const [from = 0, , keyEnd = 0] = key.range ?? [];
  const [start = keyEnd, end = keyEnd, to = keyEnd] = value?.range ?? [];
  return { from, to, scalar: isScalar(value) ? { start, end } : undefined };
}

function withValue(source: string, name: string, value: unknown, lineBreak: string): string {
  const document = parse(source);
  const before = valuesOf(source);
  if (isDeepStrictEqual(before[name], value)) return source;
  const place = placeOf(document, name);
  const { [name]: _, ...others } = before;
  const changed = replaced(source, place, { name, value, lineBreak });
  const wanted = value === undefined ? others : { ...others, [name]: value };
  // Such as for a value that another one refers to. Then the file is better left alone.
  if (!isDeepStrictEqual(valuesOf(changed), wanted)) {
    throw new SiteProblem(`Its ${name} cannot be changed here without changing something else.`);
  }
  return changed;
}

interface NewValue {
  name: string;
  value: unknown;
  lineBreak: string;
}

function replaced(source: string, place: Place | undefined, { name, value, lineBreak }: NewValue) {
  if (place === undefined) {
    const line = written({ [name]: value }, lineBreak);
    return withEnd(source, lineBreak) + line;
  }
  const { from, to, scalar } = place;
  if (value === undefined) return source.slice(0, from) + source.slice(to);
  if (scalar === undefined || typeof value === 'object') {
    const next = source.slice(to);
    return source.slice(0, from) + written({ [name]: value }, lineBreak) + next;
  }
  const before = source.slice(0, scalar.start);
  const space = /\s$/.test(before) ? '' : ' ';
  // A text over several lines includes its last line break.
  const after = source.slice(scalar.start, scalar.end).endsWith('\n') ? lineBreak : '';
  // JSON keeps text with line breaks in one line.
  const isLong = typeof value === 'string' && value.includes('\n');
  const text = isLong ? JSON.stringify(value) : written(value, lineBreak).trimEnd();
  return before + space + text + after + source.slice(scalar.end);
}

/** By the rules of YAML 1.1, which Eleventy reads, so that a title such as 7:45 stays text. */
function written(value: unknown, lineBreak: string): string {
  const text = stringify(value, {
    version: '1.1',
    lineWidth: 0,
    blockQuote: false,
    singleQuote: true,
    aliasDuplicateObjects: false,
  });
  return withLineBreaks(text, lineBreak);
}

/** A number or a date is given as it is written. */
function valuesOf(frontMatter: string): FrontMatter {
  const document = parse(frontMatter);
  try {
    visit(document, {
      Scalar(position, scalar) {
        if (position === 'key' || typeof scalar.value !== 'number') return;
        scalar.value = scalar.source ?? String(scalar.value);
      },
    });
    return (document.toJS() as FrontMatter | null) ?? {};
  } catch {
    // Such as for values that refer to each other so often that they never end.
    throw new SiteProblem('The lines at the top of its file cannot be changed here.');
  }
}

function withEnd(source: string, lineBreak: string): string {
  return source === '' || source.endsWith('\n') ? source : source + lineBreak;
}
