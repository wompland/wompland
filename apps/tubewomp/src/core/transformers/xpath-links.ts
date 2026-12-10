import xpath from 'xpath';
import { z } from 'zod';
import type { Value } from '../formats/index.ts';
import type { PortName } from '../ports.ts';
import { errorMessage } from '../errors.ts';
import { htmlDom, resolveHttpUrls, xmlDom } from './dom.ts';
import { inputOf } from './transformer.ts';
import type { Transformer } from './transformer.ts';

const configSchema = z.object({
  expression: z
    .string()
    .min(1)
    .describe('XPath 1.0 expression that selects attributes, elements or text nodes.'),
  input: z.enum(['html', 'xml']).describe('The format of the document read.').default('html'),
});
type XpathLinksConfig = z.output<typeof configSchema>;

export const xpathLinksTransformer: Transformer<XpathLinksConfig> = {
  label: 'XPath links',
  description:
    'Evaluates an XPath 1.0 expression over an HTML or XML document and lists the selected URLs. An attribute or text node gives its value; an element gives its href attribute, or its text. Relative URLs resolve against the document URL.',
  configSchema,
  defaultConfig: { expression: '//a/@href', input: 'html' },
  ports: (config) => ({
    inputs: { in: { format: config.input, list: false } },
    outputs: { out: { format: 'url', list: true } },
  }),
  run(inputs, config) {
    const { document, isHtml } = readDocument(inputs, config);
    const nodes = selectNodes(config.expression, document, isHtml);
    const urls = resolveHttpUrls(nodes.map(nodeUrlText), document.baseURI);
    return Promise.resolve({ out: { format: 'url', list: true, data: urls } });
  },
};

function readDocument(inputs: Record<PortName, Value>, config: XpathLinksConfig) {
  if (config.input === 'html') {
    return {
      document: htmlDom(inputOf(inputs, 'in', { format: 'html', list: false })),
      isHtml: true,
    };
  }
  const { xml, url } = inputOf(inputs, 'in', { format: 'xml', list: false });
  return { document: xmlDom(xml, url), isHtml: false };
}

function selectNodes(expression: string, document: Document, isHtml: boolean): Node[] {
  try {
    return xpath.parse(expression).select({ node: document, isHtml });
  } catch (error) {
    throw new Error(`XPath "${expression}" must select nodes: ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

function nodeUrlText(node: Node): string {
  if (isElement(node)) return node.getAttribute('href') ?? node.textContent ?? '';
  return node.nodeValue ?? '';
}

function isElement(node: Node): node is Element {
  return node.nodeType === node.ELEMENT_NODE;
}
