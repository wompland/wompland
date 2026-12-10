import { z } from 'zod';
import { htmlDom, resolveHttpUrls } from './dom.ts';
import { inputOf } from './transformer.ts';
import type { Transformer } from './transformer.ts';

const configSchema = z.object({
  scope: z
    .string()
    .describe('CSS selector. Only links inside matching elements are kept. Empty keeps all.')
    .default(''),
});

export const linksTransformer: Transformer<z.output<typeof configSchema>> = {
  label: 'Links',
  description:
    'Lists the http(s) URLs that the links (a[href]) in an HTML document point to, resolved against the page URL, without duplicates.',
  configSchema,
  defaultConfig: { scope: '' },
  ports: () => ({
    inputs: { in: { format: 'html', list: false } },
    outputs: { out: { format: 'url', list: true } },
  }),
  run(inputs, config) {
    const document = htmlDom(inputOf(inputs, 'in', { format: 'html', list: false }));
    const selector = config.scope.trim() === '' ? 'a[href]' : `:is(${config.scope}) a[href]`;
    const hrefs = [...document.querySelectorAll(selector)].map((a) => a.getAttribute('href') ?? '');
    const urls = resolveHttpUrls(hrefs, document.baseURI);
    return Promise.resolve({ out: { format: 'url', list: true, data: urls } });
  },
};
