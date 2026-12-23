import { XMLParser } from 'fast-xml-parser';

/** A parsed XML element or JSON object: children keyed by name, attributes by `@_name`. */
export type Node = Record<string, unknown>;

/**
 * Caps DOCTYPE entity expansion (billion laughs). `appliesTo: 'external'` keeps the
 * caps off `&amp;` and friends, which a long feed of escaped HTML uses thousands of times.
 */
const ENTITY_LIMITS = {
  enabled: true,
  appliesTo: 'external',
  maxEntitySize: 10_000,
  maxExpansionDepth: 10,
  maxTotalExpansions: 1_000,
  maxExpandedLength: 100_000,
  maxEntityCount: 100,
};

export interface XmlOptions {
  /** Elements kept as raw text. */
  stopNodes?: string[];
  /** Also decode references such as `&#38;`, and HTML's named entities. */
  numericReferences?: boolean;
}

export function parseXml(
  xml: string,
  { stopNodes = [], numericReferences = false }: XmlOptions = {},
): Node {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    parseAttributeValue: false,
    processEntities: ENTITY_LIMITS,
    htmlEntities: numericReferences,
    stopNodes,
  });
  return parser.parse(xml) as Node;
}

/** The document's root element name and node, skipping the `<?xml?>` declaration. */
export function rootElement(doc: Node): [string, unknown] {
  const entry = Object.entries(doc).find(([name]) => !name.startsWith('?'));
  if (!entry) throw new Error('not an XML document');
  return entry;
}

function first(node: unknown): unknown {
  return Array.isArray(node) ? node[0] : node;
}

export function child(node: unknown, name: string): unknown {
  const element = first(node);
  if (typeof element !== 'object' || element === null) return undefined;
  return (element as Node)[name];
}

export function list(node: unknown): unknown[] {
  if (node === undefined) return [];
  return Array.isArray(node) ? node : [node];
}

/** Trimmed text content of an element or JSON value, undefined when empty. */
export function text(node: unknown): string | undefined {
  const value = first(node);
  const raw = typeof value === 'object' ? child(value, '#text') : value;
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
  const trimmed = String(raw).trim();
  return trimmed === '' ? undefined : trimmed;
}

/** The text of each of these elements that has any. */
export function texts(nodes: unknown): string[] {
  return list(nodes)
    .map(text)
    .filter((value) => value !== undefined);
}

/** An attribute value exactly as written, undefined when absent or empty. */
export function attr(node: unknown, name: string): string | undefined {
  const value = child(node, `@_${name}`);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

export function childText(node: unknown, name: string): string | undefined {
  return text(child(node, name));
}
