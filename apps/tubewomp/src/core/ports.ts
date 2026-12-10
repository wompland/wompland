import { isFormatOrDescendant } from './formats/index.ts';
import type { FormatId } from './formats/index.ts';

export type PortName = string;

/** A port carries one value or a list of values of one format. */
export interface PortType {
  format: FormatId;
  list: boolean;
}

/** The type of a publish block's input: one value of any format. */
export interface AnyValuePort {
  format: 'any';
  list: false;
}

export type InputPortType = PortType | AnyValuePort;

export interface Ports {
  inputs: Record<PortName, InputPortType>;
  outputs: Record<PortName, PortType>;
}

/**
 * The edge rule: an output feeds an input when the list flags match and the
 * output's format is the input's format or one of its descendants.
 */
export function canConnect(output: PortType, input: InputPortType): boolean {
  if (input.format === 'any') return !output.list;
  return output.list === input.list && isFormatOrDescendant(output.format, input.format);
}

export function describePort(port: InputPortType): string {
  return port.list ? `${port.format} list` : port.format;
}
