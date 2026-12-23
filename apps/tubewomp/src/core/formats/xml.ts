import { XMLBuilder, XMLParser } from 'fast-xml-parser';

/** A parsed XML element: child elements and `@_` attributes by name, text under `#text`. */
export type XmlNode = { [name: string]: unknown };

const REPEATABLE_ELEMENTS = new Set(['item', 'entry', 'link', 'outline']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  // Despite its name, this is also what decodes numeric references such as `&#039;`.
  htmlEntities: true,
  isArray: (name) => REPEATABLE_ELEMENTS.has(name),
});

const builder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  format: true,
  suppressEmptyNode: true,
});

const XML_DECLARATION = { '?xml': { '@_version': '1.0', '@_encoding': 'UTF-8' } };

export function parseXml(xml: string): XmlNode {
  return parser.parse(xml) as XmlNode;
}

export function buildXml(root: XmlNode): string {
  return builder.build({ ...XML_DECLARATION, ...root });
}

/** The child element `name` of `node`, or an error that names the missing element. */
export function childElement(node: XmlNode, name: string): XmlNode {
  const child = node[name];
  // The parser gives an element with nothing in it, such as `<body/>`, as an empty string.
  if (child === '') return {};
  if (typeof child !== 'object' || child === null || Array.isArray(child)) {
    throw new Error(`Expected a <${name}> element`);
  }
  return child as XmlNode;
}

export function childElements(node: XmlNode, name: string): XmlNode[] {
  const children = node[name];
  return Array.isArray(children) ? (children as XmlNode[]) : [];
}

/** The text of child element `name`, whether it has attributes or not. */
export function childText(node: XmlNode, name: string): string | undefined {
  const value = node[name];
  const child: unknown = Array.isArray(value) ? value[0] : value;
  if (typeof child === 'string') return child;
  if (typeof child === 'object' && child !== null && '#text' in child) {
    return String(child['#text']);
  }
  return undefined;
}

export function attribute(node: XmlNode, name: string): string | undefined {
  const value = node[`@_${name}`];
  return typeof value === 'string' ? value : undefined;
}

/** Drops the keys whose value is undefined, so optional fields stay absent. */
export function definedOnly<T extends object>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as T;
}
