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

/** The one input and one output of a step that a map block can run on each item of a list. */
export interface MappedPorts {
  inputName: PortName;
  input: PortType;
  outputName: PortName;
  output: PortType;
}

/** Undefined when the step cannot be mapped: it must turn one value into one value. */
export function mappedPorts(ports: {
  inputs: Record<PortName, PortType>;
  outputs: Record<PortName, PortType>;
}): MappedPorts | undefined {
  const [input, ...otherInputs] = Object.entries(ports.inputs);
  const [output, ...otherOutputs] = Object.entries(ports.outputs);
  if (input === undefined || output === undefined) return undefined;
  if (otherInputs.length > 0 || otherOutputs.length > 0) return undefined;
  if (input[1].list || output[1].list) return undefined;
  return { inputName: input[0], input: input[1], outputName: output[0], output: output[1] };
}
