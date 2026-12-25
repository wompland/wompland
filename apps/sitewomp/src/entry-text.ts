import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, parseDocument, stringify, type Document } from 'yaml';

import { SiteProblem } from './site-problem.ts';

/** Reading more takes long enough to keep others waiting. */
const MAX_FRONT_MATTER_CHARACTERS = 16 * 1024;

/** What a person edits of a Markdown file. */
export interface EntryContent {
  /** One line of text for each field. Empty for one that the file does not have. */
  fields: Record<string, string>;
  /** The Markdown, without the empty lines around it. Its lines end in `\n`. */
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

export function readEntry(text: string, fieldNames: string[]): EntryContent {
  const { frontMatter, body } = partsOf(text);
  const document = parse(frontMatter);
  const fields = Object.fromEntries(
    fieldNames.map((name) => [name, fieldIn(document, name)?.text ?? '']),
  );
  return { fields, body: withLineBreaks(body, '\n') };
}

/** Gives `text` with new content. What `content` does not change stays as it is, to the byte. */
export function writeEntry(text: string, content: EntryContent): string {
  const lineBreak = text.includes('\r\n') ? '\r\n' : '\n';
  const parts = partsOf(text);
  for (const [name, value] of Object.entries(content.fields)) {
    parts.frontMatter = withField(parts.frontMatter, name, value, lineBreak);
  }
  if (parts.opening === '' && parts.frontMatter !== '') {
    parts.opening = `---${lineBreak}`;
    parts.closing = `---${lineBreak}${lineBreak}`;
  }
  const { body } = splitBody(withLineBreaks(content.body, lineBreak));
  if (body !== withLineBreaks(parts.body, lineBreak)) {
    parts.body = body;
    if (parts.closing !== '' && !parts.closing.endsWith('\n')) parts.closing += lineBreak;
    parts.ending ||= lineBreak;
  }
  const { opening, frontMatter, closing, ending } = parts;
  return opening + frontMatter + closing + parts.body + ending;
}

/** A form shows a value in one line. */
export function oneLine(text: string): string {
  const lines = text.split(/[\r\n]+/).map((line) => line.trim());
  return lines.join(' ').trim();
}

/** Finds the front matter between two lines of `---`, where Eleventy finds it. */
function partsOf(text: string): Parts {
  const [opening] = /^\uFEFF?---(?!-)[^\n]*(\n|$)/.exec(text) ?? [];
  if (opening === undefined) {
    const { leading, ...rest } = splitBody(text);
    return { opening: '', frontMatter: '', closing: leading, ...rest };
  }
  if (opening.trim() !== '---') {
    throw new SiteProblem('Its front matter is not YAML, so it cannot be changed here.');
  }
  const rest = text.slice(opening.length);
  const end = /(?<![^\n])---[^\n]*(\n|$)/.exec(rest);
  if (end === null) throw new SiteProblem('Its front matter has no end.');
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

function parse(frontMatter: string): Document {
  if (frontMatter.length > MAX_FRONT_MATTER_CHARACTERS) {
    throw new SiteProblem('Its front matter is too long to change here.');
  }
  const document = parseDocument(frontMatter);
  const [error] = document.errors;
  if (error !== undefined) throw new SiteProblem(`Its front matter is not valid. ${error.message}`);
  if (document.contents !== null && !isMap(document.contents)) {
    throw new SiteProblem('Its front matter is not a list of names and values.');
  }
  return document;
}

/** A value in the front matter, and where it is. Undefined when there is none. */
function fieldIn(document: Document, name: string) {
  const value = document.get(name, true);
  if (value === undefined) return undefined;
  if (!isScalar(value) || !value.range) {
    throw new SiteProblem(`Its ${name} is not a line of text, so it cannot be changed here.`);
  }
  const [start, end] = value.range;
  // A number or a date is shown as it is written.
  const text = value.value === null ? '' : (value.source ?? '');
  return { start, end, text: oneLine(text) };
}

function withField(source: string, name: string, value: string, lineBreak: string): string {
  const document = parse(source);
  const field = fieldIn(document, name);
  if ((field?.text ?? '') === oneLine(value)) return source;
  // By the rules of YAML 1.1, which Eleventy reads, so that a title such as 7:45 stays text.
  const written = stringify(value, { version: '1.1', lineWidth: 0, blockQuote: false }).trimEnd();
  const changed =
    field === undefined
      ? `${withEnd(source, lineBreak)}${name}: ${written}${lineBreak}`
      : replaced(source, field, written, lineBreak);
  // Such as for a value that another one refers to. Then the file is better left alone.
  if (!isDeepStrictEqual(valuesOf(changed), { ...valuesOf(source), [name]: value })) {
    throw new SiteProblem(`Its ${name} cannot be changed here without changing something else.`);
  }
  return changed;
}

function valuesOf(frontMatter: string): object {
  try {
    return (parse(frontMatter).toJS() as object | null) ?? {};
  } catch {
    // Such as for values that refer to each other so often that they never end.
    throw new SiteProblem('Its front matter cannot be changed here.');
  }
}

function replaced(
  source: string,
  { start, end }: { start: number; end: number },
  written: string,
  lineBreak: string,
): string {
  const before = source.slice(0, start);
  const space = /\s$/.test(before) ? '' : ' ';
  // A text over several lines includes its last line break.
  const after = source.slice(start, end).endsWith('\n') ? lineBreak : '';
  return before + space + written + after + source.slice(end);
}

function withEnd(source: string, lineBreak: string): string {
  return source === '' || source.endsWith('\n') ? source : source + lineBreak;
}
