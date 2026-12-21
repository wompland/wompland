import { XMLParser } from 'fast-xml-parser';

/** A parsed XML element: children keyed by name, attributes by `@_name`. */
export type Node = Record<string, unknown>;

/** Caps DOCTYPE entity expansion (billion laughs) and leaves `&amp;` and friends alone. */
const ENTITY_LIMITS = {
  enabled: true,
  appliesTo: 'external',
  maxEntitySize: 10_000,
  maxExpansionDepth: 10,
  maxTotalExpansions: 1_000,
  maxExpandedLength: 100_000,
  maxEntityCount: 100,
} as const;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
  processEntities: ENTITY_LIMITS,
});

export function parseXml(xml: string): Node {
  return parser.parse(xml) as Node;
}

/**
 * The name of the first element, past any declaration, comments and doctype. Finding it
 * first keeps web pages, which can be megabytes long, away from the XML parser.
 */
export function rootName(text: string): string | undefined {
  let at = 0;
  for (;;) {
    while (/\s/.test(text.charAt(at))) at += 1;
    const end = PROLOG.find(({ opens }) => text.startsWith(opens, at))?.closes;
    if (end === undefined) break;
    const close = text.indexOf(end, at);
    if (close === -1) return undefined;
    at = close + end.length;
  }
  return /^<([\w:-]+)/.exec(text.slice(at, at + 100))?.[1];
}

const PROLOG = [
  { opens: '<?', closes: '?>' },
  { opens: '<!--', closes: '-->' },
  { opens: '<!', closes: '>' },
];

/** Every child element with this name. */
export function children(node: unknown, name: string): unknown[] {
  const value = isNode(node) ? node[name] : undefined;
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function child(node: unknown, name: string): unknown {
  return children(node, name)[0];
}

/** An element's text with its whitespace collapsed, or undefined when it has none. */
export function childText(node: unknown, name: string): string | undefined {
  const element = child(node, name);
  const value = isNode(element) ? element['#text'] : element;
  return typeof value === 'string' ? collapsed(value) : undefined;
}

/** An attribute, whatever the case of its name: OPML files in the wild say both `xmlUrl` and `xmlurl`. */
export function attribute(node: unknown, name: string): string | undefined {
  if (!isNode(node)) return undefined;
  const wanted = `@_${name}`.toLowerCase();
  const value = Object.entries(node).find(([key]) => key.toLowerCase() === wanted)?.[1];
  return typeof value === 'string' ? collapsed(value) : undefined;
}

function collapsed(text: string): string | undefined {
  return text.replace(/\s+/g, ' ').trim() || undefined;
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
