import { formText } from './form-text.ts';
import {
  cut,
  oneLine,
  PIN_LIMITS,
  splitTags,
  type Pin,
  type PinFields,
  type Shelf,
} from './pin.ts';

/** What the fields of a pin's form show, which need not make a pin. */
export interface PinFormValues extends Omit<PinFields, 'tags'> {
  /** With commas in between. */
  tags: string;
}

export const valuesOf = (pin: Pin): PinFormValues => ({ ...pin, tags: pin.tags.join(', ') });

/** What the address of an empty form says to fill in, as the bookmarklet does. */
export function prefilledValues(
  params: Record<string, string | undefined>,
  shelf: Shelf,
): PinFormValues {
  const { url = '', title = '', description = '', tag = '' } = params;
  return {
    url,
    title: cut(oneLine(title), PIN_LIMITS.title),
    description: cut(description.trim(), PIN_LIMITS.description),
    tags: tag,
    readLater: false,
    isPrivate: shelf === 'private',
  };
}

export interface SubmittedPin {
  values: PinFormValues;
  fields: PinFields;
}

export function readPinForm(form: Record<string, unknown>): SubmittedPin {
  const text = (name: string) => formText(form, name);
  const values = {
    url: text('url'),
    title: text('title'),
    description: text('description').replace(/\r\n/g, '\n'),
    tags: text('tags'),
    readLater: text('readLater') !== '',
    isPrivate: text('isPrivate') !== '',
  };
  return { values, fields: { ...values, tags: splitTags(values.tags) } };
}
