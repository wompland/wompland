import { baseKeymap, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import {
  ellipsis,
  InputRule,
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
} from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { MarkType, Node, NodeType } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import {
  EditorState,
  NodeSelection,
  TextSelection,
  type Command as EditorCommand,
} from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';

import { takeFiles } from './take-files.ts';
import { OpenedMarkdown, schema } from './markdown-document.ts';
import { readSize, writeSize } from './picture-size.ts';
import type { Command, Picture, Selected, Writer, WriterOptions } from './writer.ts';

const { nodes, marks } = schema;

/** Shows Markdown as readers see it. */
export function visualWriter(options: WriterOptions): Writer {
  const { parent, markdown, onChange, onSelect, onFiles, sourceOf } = options;
  const opened = new OpenedMarkdown(markdown);
  const view: EditorView = new EditorView(parent, {
    state: EditorState.create({ doc: opened.document, plugins: plugins() }),
    attributes: { class: 'prose-editor', 'aria-label': 'Text', role: 'textbox' },
    nodeViews: { image: (node) => ({ dom: imageOf(node, sourceOf) }) },
    dispatchTransaction(transaction) {
      view.updateState(view.state.apply(transaction));
      if (transaction.docChanged) onChange();
      onSelect();
    },
    handlePaste: (_view, event) => takeFiles(event, event.clipboardData, onFiles),
    handleDrop: (_view, event) => takeFiles(event, event.dataTransfer, onFiles),
  });
  const run = (command: EditorCommand) => {
    command(view.state, view.dispatch);
    view.focus();
  };
  return {
    markdown: () => opened.markdownOf(view.state.doc),
    run: (command) => run(COMMANDS[command]),
    selected: () => selectedIn(view.state),
    setLink: (address) => run(linkTo(address)),
    addPicture: ({ address, alt }) =>
      run(onItsOwn(nodes.image.create({ src: address, alt: alt || null }))),
    changePicture: (picture) => {
      const { selection, tr } = view.state;
      if (!isPicture(selection)) return;
      const { address: src } = picture;
      const alt = writeSize(picture) || null;
      tr.setNodeMarkup(selection.from, null, { ...selection.node.attrs, src, alt });
      view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, selection.from)));
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}

const COMMANDS: Record<Command, EditorCommand> = {
  bold: toggleMark(marks.strong),
  italic: toggleMark(marks.em),
  code: toggleMark(marks.code),
  heading: nextHeading,
  bullets: toggleList(nodes.bullet_list),
  numbers: toggleList(nodes.ordered_list),
  quote: wrapIn(nodes.blockquote),
};

function plugins() {
  const newLine: EditorCommand = (state, dispatch) => {
    dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
    return true;
  };
  return [
    inputRules({
      rules: [
        ellipsis,
        markRule(/(?:^|[^*])(\*\*([^*\s](?:[^*]*[^*\s])?)\*\*)$/, marks.strong),
        markRule(/(?:^|[^*\w])(\*([^*\s](?:[^*]*[^*\s])?)\*)$/, marks.em),
        markRule(/(?:^|[^`])(`([^`]+)`)$/, marks.code),
        textblockTypeInputRule(/^(#{2,6})\s$/, nodes.heading, ([, signs = '']) => ({
          level: signs.length,
        })),
        textblockTypeInputRule(/^```$/, nodes.code_block),
        wrappingInputRule(/^\s*>\s$/, nodes.blockquote),
        wrappingInputRule(/^\s*[-+*]\s$/, nodes.bullet_list),
        wrappingInputRule(/^(\d+)\.\s$/, nodes.ordered_list, ([, order]) => ({
          order: Number(order),
        })),
      ],
    }),
    keymap({
      'Mod-b': COMMANDS.bold,
      'Mod-i': COMMANDS.italic,
      'Mod-`': COMMANDS.code,
      'Mod-z': undo,
      'Shift-Mod-z': redo,
      'Mod-y': redo,
      'Shift-Enter': newLine,
      Enter: splitListItem(nodes.list_item),
      'Mod-[': liftListItem(nodes.list_item),
      'Mod-]': sinkListItem(nodes.list_item),
    }),
    keymap(baseKeymap),
    history(),
  ];
}

/** For whoever types Markdown here too. The first group is all of it, and the second the words in it. */
function markRule(pattern: RegExp, type: MarkType): InputRule {
  return new InputRule(pattern, ({ tr }, match, _start, end) => {
    const [, typed = '', words = ''] = match;
    // The last sign is not in the document yet.
    const start = end - typed.length + 1;
    const sign = (typed.length - words.length) / 2;
    tr.delete(start + sign + words.length, end).delete(start, start + sign);
    return tr.addMark(start, start + words.length, type.create()).removeStoredMark(type);
  });
}

/** From text to a heading of a section, to one below that, and back. The title of a page is the first level. */
function nextHeading(...[state, dispatch, view]: Parameters<EditorCommand>): boolean {
  const { parent } = state.selection.$from;
  const level = parent.type === nodes.heading ? (parent.attrs.level as number) : 1;
  const next =
    level === 3
      ? setBlockType(nodes.paragraph)
      : setBlockType(nodes.heading, { level: level === 2 ? 3 : 2 });
  return next(state, dispatch, view);
}

function toggleList(type: NodeType): EditorCommand {
  return (state, dispatch, view) =>
    wrapInList(type, { tight: true })(state, dispatch, view) ||
    liftListItem(nodes.list_item)(state, dispatch, view);
}

/** Puts a picture below the text with the cursor, because in the middle of a line it tears that apart. */
function onItsOwn(picture: Node): EditorCommand {
  return ({ selection, tr }, dispatch) => {
    const { $from, to } = selection;
    const paragraph = nodes.paragraph.create(null, picture);
    const { parent } = $from;
    const isEmpty = parent.type === nodes.paragraph && parent.childCount === 0;
    if (isEmpty) tr.replaceWith($from.before(), $from.after(), paragraph);
    else tr.insert(parent.isTextblock ? $from.after() : to, paragraph);
    const start = isEmpty ? $from.before() : parent.isTextblock ? $from.after() : to;
    // The next picture goes below this one.
    tr.setSelection(TextSelection.near(tr.doc.resolve(start + paragraph.nodeSize - 1), -1));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Around the words that are selected, or the address itself where none are. */
function linkTo(address: string | undefined): EditorCommand {
  return (state, dispatch) => {
    const { from, to, empty } = state.selection;
    const range = linkAround(state) ?? { from, to };
    const { tr } = state;
    if (address === undefined) {
      dispatch?.(tr.removeMark(range.from, range.to, marks.link));
      return true;
    }
    const mark = marks.link.create({ href: address });
    if (empty && linkAround(state) === undefined) {
      tr.insert(from, schema.text(address, [mark]));
    } else tr.removeMark(range.from, range.to, marks.link).addMark(range.from, range.to, mark);
    dispatch?.(tr);
    return true;
  };
}

/** The whole link that the cursor is in. */
function linkAround({ selection }: EditorState) {
  const { $from } = selection;
  const mark =
    marks.link.isInSet($from.marks()) ?? marks.link.isInSet($from.nodeAfter?.marks ?? []);
  if (mark === undefined) return undefined;
  let start = $from.start();
  let range: { from: number; to: number; address: string } | undefined;
  $from.parent.forEach((child) => {
    const end = start + child.nodeSize;
    if (mark.isInSet(child.marks)) {
      if (range?.to === start) range.to = end;
      else if (range === undefined || range.to < $from.pos) {
        range = { from: start, to: end, address: mark.attrs.href as string };
      }
    }
    start = end;
  });
  return range;
}

const isPicture = (selection: EditorState['selection']): selection is NodeSelection =>
  selection instanceof NodeSelection && selection.node.type === nodes.image;

function selectedIn(state: EditorState): Selected {
  const { selection } = state;
  if (isPicture(selection)) return { picture: pictureOf(selection.node) };
  return selection instanceof TextSelection ? { link: linkAround(state)?.address } : {};
}

function pictureOf(node: Node): Picture {
  const { src, alt } = node.attrs as { src: string; alt: string | null };
  return { address: src, ...readSize(alt ?? '') };
}

function imageOf(node: Node, sourceOf: (address: string) => string): HTMLImageElement {
  const { address, alt, width, height } = pictureOf(node);
  const image = document.createElement('img');
  image.src = sourceOf(address);
  image.alt = alt;
  if (width !== undefined) image.width = width;
  if (height !== undefined) image.style.aspectRatio = `${width} / ${height}`;
  return image;
}
