import type { Subscription, Url } from '@wompland/domain';
import type { z } from 'zod';
import type { FormatId, FormatValues, Value } from '../formats/index.ts';
import type { PortName, PortType } from '../ports.ts';

/** The feeds found at sites in earlier runs. */
export interface DiscoveredFeeds {
  /** The site's feed, `none` when its page names none, or undefined when it must be looked up. */
  find(site: Url): Subscription | 'none' | undefined;
  save(site: Url, answer: Subscription | 'none'): void;
  /** Whether the feed was reported broken, and has not been read since. */
  isReportedBroken(feedUrl: Url): boolean;
}

/** The only way a transformer reaches the outside world. */
export interface RunContext {
  fetch: typeof fetch;
  signal: AbortSignal;
  discoveredFeeds?: DiscoveredFeeds;
}

export interface TransformerPorts {
  inputs: Record<PortName, PortType>;
  outputs: Record<PortName, PortType>;
}

export interface Transformer<C> {
  label: string;
  description: string;
  /** Also rendered as the block's config form. */
  configSchema: z.ZodType<C>;
  /** The config a new block starts with, and the one the catalog shows ports for. */
  defaultConfig: C;
  ports(config: C): TransformerPorts;
  run(
    inputs: Record<PortName, Value>,
    config: C,
    context: RunContext,
  ): Promise<Record<PortName, Value>>;
}

/** The data a port of format F carries: one item, or a list when L is true. */
export type PortData<F extends FormatId, L extends boolean> = L extends true
  ? FormatValues[F][]
  : FormatValues[F];

/** Reads input `port`, or throws when the engine handed over something else. */
export function inputOf<F extends FormatId, L extends boolean>(
  inputs: Record<PortName, Value>,
  port: PortName,
  type: { format: F; list: L },
): PortData<F, L> {
  const value = inputs[port];
  if (value?.format !== type.format || value.list !== type.list) {
    throw new Error(`Input "${port}" must be ${type.format}${type.list ? ' list' : ''}`);
  }
  return value.data as PortData<F, L>;
}
