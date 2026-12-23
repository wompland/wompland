import type { IconImage } from '../../src/icons/image.ts';

/** The first bytes of a PNG, and some more. */
export const PNG = Buffer.from('\x89PNG\r\n\x1a\n more', 'latin1');

export const PNG_ICON: IconImage = { type: 'image/png', bytes: PNG };
