export interface Described {
  alt: string;
  /** In pixels. Undefined is the size of the file. */
  width?: number | undefined;
  /** Only where the Markdown says so. Otherwise the picture keeps its shape. */
  height?: number | undefined;
}

/** Of a description such as `A kite|300` or `A kite|300x200`, as 11ty-mdweb and Obsidian read it. */
const SIZE = /\|([1-9]\d{0,3})(?:x([1-9]\d{0,3}))?$/;

/** Takes the size off the description that the Markdown has. */
export function readSize(written: string): Described {
  const size = SIZE.exec(written);
  if (size === null) return { alt: written };
  const [text, width, height] = size;
  return {
    alt: written.slice(0, -text.length),
    width: Number(width),
    height: height === undefined ? undefined : Number(height),
  };
}

export function writeSize({ alt, width, height }: Described): string {
  if (width === undefined) return alt;
  return `${alt}|${width}${height === undefined ? '' : `x${height}`}`;
}

/** The same shape at another width. Without a width the picture has the size of its file. */
export function resized<Sized extends Described>(picture: Sized, width: number | undefined): Sized {
  const { width: oldWidth, height } = picture;
  if (width === undefined || oldWidth === undefined || height === undefined) {
    return { ...picture, width, height: undefined };
  }
  return { ...picture, width, height: Math.max(1, Math.round((height * width) / oldWidth)) };
}
