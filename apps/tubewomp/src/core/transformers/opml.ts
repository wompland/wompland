import { z } from 'zod';
import { inputOf } from './transformer.ts';
import type { Transformer } from './transformer.ts';

const configSchema = z.object({
  title: z.string().describe('The title of the subscription list.').default('Subscriptions'),
});

export const opmlTransformer: Transformer<z.output<typeof configSchema>> = {
  label: 'OPML',
  description: 'Collects a list of subscriptions into an OPML subscription list.',
  configSchema,
  defaultConfig: { title: 'Subscriptions' },
  ports: () => ({
    inputs: { in: { format: 'subscription', list: true } },
    outputs: { out: { format: 'opml', list: false } },
  }),
  run(inputs, config) {
    const subscriptions = inputOf(inputs, 'in', { format: 'subscription', list: true });
    return Promise.resolve({
      out: { format: 'opml', list: false, data: { title: config.title, subscriptions } },
    });
  },
};
