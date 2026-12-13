import type { OutlineNode } from '../types.ts';
import { MAX_OUTLINE_DEPTH, MAX_OUTLINE_NODES } from './limits.ts';
import { list, type Node } from './xml.ts';

const OUTLINE = 'source:outline';
/**
 * The attributes kept, under the lowercased names FeedLand's parser reports: the ones
 * `src/render/outline.ts` reads, and `created`, which FeedLand keeps too.
 */
const KEPT_ATTRIBUTES = new Set<string>([
  ...['text', 'created', 'permalink'],
  ...['type', 'image', 'imagelink', 'inlineimage', 'collapse', 'iscomment'],
  ...['flnumberedsubs', 'flbulletedsubs', 'flcodesubs', 'flsinglespacemarkdown'],
]);

interface Budget {
  nodesLeft: number;
}

/**
 * The first `<source:outline>` element in FeedLand's shape, cut below
 * {@link MAX_OUTLINE_DEPTH} levels and after {@link MAX_OUTLINE_NODES} nodes. The
 * values are the feed's own.
 */
export function readOutline(element: unknown): OutlineNode | undefined {
  const root = list(element)[0];
  if (!isElement(root)) return undefined;
  return readNode(root, 0, { nodesLeft: MAX_OUTLINE_NODES - 1 });
}

function readNode(element: Node, depth: number, budget: Budget): OutlineNode {
  const children = depth < MAX_OUTLINE_DEPTH ? list(element[OUTLINE]) : [];
  const subs: OutlineNode[] = [];
  for (const sub of children.filter(isElement)) {
    if (budget.nodesLeft === 0) break;
    budget.nodesLeft -= 1;
    subs.push(readNode(sub, depth + 1, budget));
  }
  const node: OutlineNode = readAttributes(element);
  if (subs.length > 0) node.subs = subs;
  return node;
}

function readAttributes(element: Node): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const [key, value] of Object.entries(element)) {
    const name = key.slice(2).toLowerCase();
    if (key.startsWith('@_') && typeof value === 'string' && KEPT_ATTRIBUTES.has(name))
      attributes[name] = value.toWellFormed();
  }
  return attributes;
}

/**
 * An outline read back from a stored row. Undefined unless the JSON is an outline
 * within the limits `readOutline` keeps one to, so a row that anything else wrote
 * cannot make the renderer throw, or walk down subs without end.
 */
export function storedOutline(json: string): OutlineNode | undefined {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return undefined;
  }
  return isOutline(value, 0, { nodesLeft: MAX_OUTLINE_NODES }) ? value : undefined;
}

function isOutline(value: unknown, depth: number, budget: Budget): value is OutlineNode {
  if (!isElement(value) || depth > MAX_OUTLINE_DEPTH || budget.nodesLeft === 0) return false;
  budget.nodesLeft -= 1;
  return Object.entries(value).every(([name, attribute]) =>
    name === 'subs'
      ? Array.isArray(attribute) && attribute.every((sub) => isOutline(sub, depth + 1, budget))
      : typeof attribute === 'string',
  );
}

function isElement(node: unknown): node is Node {
  return typeof node === 'object' && node !== null && !Array.isArray(node);
}
