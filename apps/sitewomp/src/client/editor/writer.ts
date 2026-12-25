export type Command =
  | 'bold'
  | 'italic'
  | 'code'
  | 'heading'
  | 'bullets'
  | 'numbers'
  | 'quote'
  | 'code-block'
  | 'undo'
  | 'redo';

export interface Picture {
  address: string;
  alt: string;
}

/** What the toolbar asks about where the cursor is. */
export interface Selected {
  /** The address of the link there. */
  link?: string | undefined;
  picture?: Picture | undefined;
}

/** A way to write Markdown. The visual one and the plain one do the same for the toolbar. */
export interface Writer {
  markdown(): string;
  run(command: Command): void;
  selected(): Selected;
  /** Undefined takes the link away. */
  setLink(address: string | undefined): void;
  addPicture(picture: Picture): void;
  /** Describes the picture that is selected. */
  describePicture(alt: string): void;
  focus(): void;
  destroy(): void;
}

export interface WriterOptions {
  parent: HTMLElement;
  markdown: string;
  onChange: () => void;
  onSelect: () => void;
  /** Pictures that the person drops or pastes. */
  onFiles: (files: File[]) => void;
  sourceOf: (address: string) => string;
}
