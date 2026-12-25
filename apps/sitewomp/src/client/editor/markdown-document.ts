import MarkdownIt, { type Token } from 'markdown-it';
import {
  defaultMarkdownParser,
  defaultMarkdownSerializer,
  MarkdownParser,
  MarkdownSerializer,
  schema as markdownSchema,
} from 'prosemirror-markdown';
import { Schema, type Node } from 'prosemirror-model';

/** Markdown that the visual editor cannot show, such as a table. A person edits it as it is written. */
const SOURCE = 'source';

type NodeName =
  | 'doc'
  | 'text'
  | typeof SOURCE
  | 'paragraph'
  | 'heading'
  | 'blockquote'
  | 'code_block'
  | 'bullet_list'
  | 'ordered_list'
  | 'list_item'
  | 'hard_break'
  | 'image';
type MarkName = 'strong' | 'em' | 'code' | 'link';

export const schema = new Schema<NodeName, MarkName>({
  nodes: markdownSchema.spec.nodes.addBefore('code_block', SOURCE, {
    content: 'text*',
    group: 'block',
    code: true,
    defining: true,
    marks: '',
    parseDOM: [{ tag: 'pre[data-source]', preserveWhitespace: 'full' }],
    toDOM: () => ['pre', { 'data-source': 'true', title: 'Markdown' }, 0],
  }),
  marks: markdownSchema.spec.marks,
});

/** As 11ty-mdweb reads Markdown, so that both agree on what is a block. */
const reader = new MarkdownIt({ html: true, linkify: true });
// The text of an address stays as it is written.
reader.normalizeLinkText = (address) => address;

const SHOWN = new Set([
  ...['paragraph_open', 'paragraph_close', 'heading_open', 'heading_close', 'inline', 'text'],
  ...['blockquote_open', 'blockquote_close', 'bullet_list_open', 'bullet_list_close'],
  ...['ordered_list_open', 'ordered_list_close', 'list_item_open', 'list_item_close'],
  ...['code_block', 'fence', 'hr', 'image', 'hardbreak', 'softbreak', 'code_inline'],
  ...['em_open', 'em_close', 'strong_open', 'strong_close', 'link_open', 'link_close'],
]);

/** Where a block was in the Markdown that was opened. */
interface Origin {
  opened: OpenedMarkdown;
  index: number;
}

interface Block {
  /** The empty lines before it. */
  before: string;
  source: string;
}

/**
 * Markdown that someone opened in the visual editor. ProseMirror never changes a node, it makes a new
 * one, so a block that is still the same node was not edited. Such a block is saved as it was written,
 * to the byte. Only the others are written again.
 */
export class OpenedMarkdown {
  readonly document: Node;
  readonly #blocks: Block[];
  readonly #ending: string;
  readonly #origins = new WeakMap<Node, Origin>();

  constructor(markdown: string) {
    const { blocks, nodes, ending } = read(markdown);
    this.#blocks = blocks;
    this.#ending = ending;
    nodes.forEach((node, index) => this.#origins.set(node, { opened: this, index }));
    const content = nodes.length === 0 ? [schema.node('paragraph')] : nodes;
    this.document = schema.node('doc', null, content);
  }

  /** The Markdown of a later state of the document. */
  markdownOf(document: Node): string {
    let markdown = '';
    let previous: number | undefined;
    document.forEach((node, _offset, position) => {
      const index = this.#origins.get(node)?.index;
      const block = index === undefined ? undefined : this.#blocks[index];
      const text = block?.source ?? write(node);
      if (text === '' && block === undefined) return;
      const isFirst = position === 0 && index === 0;
      const isNext = index !== undefined && previous !== undefined && index === previous + 1;
      if (block !== undefined && (isFirst || isNext)) markdown += block.before;
      else if (markdown !== '') markdown += '\n\n';
      markdown += text;
      previous = index;
    });
    return previous === this.#blocks.length - 1 && previous >= 0
      ? markdown + this.#ending
      : markdown;
  }
}

function read(markdown: string): { blocks: Block[]; nodes: Node[]; ending: string } {
  const lines = markdown.split('\n');
  const blocks: Block[] = [];
  const nodes: Node[] = [];
  let end = 0;
  let empty: string[] = [];
  const add = (from: number, to: number, nodeOf: (source: string) => Node) => {
    let last = to;
    while (last > from && isEmpty(lines[last - 1])) last--;
    if (last === from) return;
    const source = lines.slice(from, last).join('\n');
    const lineBreak = blocks.length === 0 ? '' : '\n';
    blocks.push({ before: lineBreak + empty.map((line) => `${line}\n`).join(''), source });
    nodes.push(nodeOf(source));
    empty = lines.slice(last, to);
  };
  /** Lines without a block, such as `[home]: /`. */
  const addRest = (to: number) => {
    let from = end;
    while (from < to && isEmpty(lines[from])) empty.push(lines[from++] ?? '');
    add(from, to, sourceNode);
  };
  for (const tokens of blocksOf(tokensOf(markdown))) {
    const [from, to] = tokens[0]?.map ?? [end, end];
    addRest(from);
    add(from, to, (source) => nodeFrom(tokens) ?? sourceNode(source));
    end = to;
  }
  addRest(lines.length);
  return { blocks, nodes, ending: empty.map((line) => `\n${line}`).join('') };
}

/** An address without anything around it is no link here, but text, so that it is written again without. */
function tokensOf(markdown: string): Token[] {
  const tokens = reader.parse(markdown, {});
  for (const token of tokens) {
    token.children &&= token.children.filter(({ markup }) => markup !== 'linkify');
  }
  return tokens;
}

const isEmpty = (line = '') => line.trim() === '';

const sourceNode = (source: string) => schema.node(SOURCE, null, [schema.text(source)]);

/** The tokens of each block of the document itself. */
function blocksOf(tokens: Token[]): Token[][] {
  const blocks: Token[][] = [];
  let depth = 0;
  for (const token of tokens) {
    if (depth === 0) blocks.push([]);
    blocks.at(-1)?.push(token);
    depth += token.nesting;
  }
  return blocks;
}

/** Undefined for a block with something in it that the visual editor would lose. */
function nodeFrom(tokens: Token[]): Node | undefined {
  if (!tokens.every(isShown)) return undefined;
  const parser = new MarkdownParser(schema, { parse: () => tokens }, defaultMarkdownParser.tokens);
  const { childCount, firstChild } = parser.parse('');
  return childCount === 1 && firstChild !== null ? firstChild : undefined;
}

function isShown({ type, content, children }: Token): boolean {
  if (!SHOWN.has(type)) return false;
  const inner = children ?? [];
  // The editor keeps the description of a picture as one plain text.
  if (type === 'image') return inner.every((child) => child.type === 'text') && inner.length < 2;
  // Eleventy runs what is in these.
  if (type === 'inline' && /\{[{%]/.test(content)) return false;
  // A callout, whose first line has to stay one. The editor joins the lines of a paragraph.
  if (type === 'inline' && /^\[![A-Z]+\].*\n/i.test(content)) return false;
  // Written again, it would be a footnote.
  const isLikeNote = inner.some(
    (child, index) => inner[index - 1]?.type === 'link_open' && child.content.startsWith('^'),
  );
  return !isLikeNote && inner.every(isShown);
}

/** What a person writes for an address, a wiki link, a footnote, a task or a callout is no text to escape. */
const LITERAL = new RegExp(
  `(${[
    String.raw`https?:\/\/[^\s<>]+`,
    String.raw`\[\[[^[\]\n<&]+\]\]`,
    String.raw`\[\^[^[\]\s<&]+\]`,
    String.raw`\[[ xX]\](?=\s)`,
    String.raw`\[![A-Z]+\]`,
  ].join('|')})`,
);

const writer = new MarkdownSerializer(
  {
    ...defaultMarkdownSerializer.nodes,
    bullet_list: (state, node) => state.renderList(node, '  ', () => '- '),
    source: (state, node) => {
      state.text(node.textContent, false);
      state.closeBlock(node);
    },
    text: (state, node) => {
      // The types of the package leave out that it writes an address in <> now.
      const { inAutolink = false } = state as { inAutolink?: boolean };
      const text = node.text ?? '';
      if (inAutolink) {
        // It is between < and >, so it cannot have these itself.
        return state.text(text.replaceAll('<', '%3C').replaceAll('>', '%3E'), false);
      }
      const isLink = node.marks.some(({ type }) => type.name === 'link');
      if (isLink) return state.text(text);
      // Every second part is one of those that the pattern found.
      text.split(LITERAL).forEach((part, index) => {
        state.text(part, index % 2 === 0);
      });
    },
  },
  defaultMarkdownSerializer.marks,
  // What a person typed as text is no HTML.
  { escapeExtraCharacters: /<(?=[a-z/!?])|&(?=#?\w+;)/gi },
);

function write(node: Node): string {
  const document = schema.node('doc', null, [node]);
  return writer.serialize(document, { tightLists: true }).trimEnd();
}
