import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands';
import { markdown as markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorSelection } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';

import { takeFiles } from './take-files.ts';
import type { Command, Writer, WriterOptions } from './writer.ts';

const LOOK = EditorView.theme({
  '&': { fontSize: '1rem' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65' },
  '.cm-content': { minHeight: '20rem', padding: '1rem 0', caretColor: 'var(--color-primary)' },
  '.cm-line': { padding: '0 1rem' },
  '.cm-gutters': {
    backgroundColor: 'var(--color-base-200)',
    color: 'var(--muted)',
    border: 'none',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '.cm-cursor': { borderLeftColor: 'var(--color-primary)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    { backgroundColor: 'var(--color-base-300)' },
});

const COLORS = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: [tags.link, tags.url], color: 'var(--color-primary)' },
  { tag: [tags.processingInstruction, tags.meta, tags.quote], color: 'var(--muted)' },
]);

/** Shows Markdown as it is written. */
export function markdownWriter(options: WriterOptions & { nonce: string }): Writer {
  const { parent, markdown, onChange, onSelect, onFiles, nonce } = options;
  const view = new EditorView({
    parent,
    doc: markdown,
    extensions: [
      EditorView.cspNonce.of(nonce),
      LOOK,
      syntaxHighlighting(COLORS),
      markdownLanguage(),
      lineNumbers(),
      highlightActiveLine(),
      drawSelection(),
      history(),
      keymap.of([
        { key: 'Mod-b', run: () => (around('**'), true) },
        { key: 'Mod-i', run: () => (around('*'), true) },
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': 'Text in Markdown', spellcheck: 'true' }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange();
        if (update.selectionSet || update.docChanged) onSelect();
      }),
      EditorView.domEventHandlers({
        paste: (event) => takeFiles(event, event.clipboardData, onFiles),
        drop: (event) => takeFiles(event, event.dataTransfer, onFiles),
      }),
    ],
  });

  const around = (mark: string, end = mark) => {
    view.dispatch(
      view.state.changeByRange(({ from, to }) => ({
        changes: [
          { from, insert: mark },
          { from: to, insert: end },
        ],
        range: EditorSelection.range(from + mark.length, to + mark.length),
      })),
    );
  };
  /** Gives each selected line another start, or takes it away where all have it. */
  const startLines = (start: string | ((line: number) => string), old: RegExp) => {
    const { doc, selection } = view.state;
    const first = doc.lineAt(selection.main.from).number;
    const last = doc.lineAt(selection.main.to).number;
    const lines = Array.from({ length: last - first + 1 }, (_, index) => doc.line(first + index));
    const startOf = (index: number) => (typeof start === 'string' ? start : start(index + 1));
    const isThere = lines.every(({ text }, index) => text.startsWith(startOf(index)));
    view.dispatch({
      changes: lines.map(({ from, text }, index) => ({
        from,
        to: from + (old.exec(text)?.[0].length ?? 0),
        insert: isThere ? '' : startOf(index),
      })),
    });
  };
  const LIST = /^(\s*[-+*]\s|\s*\d+\.\s)?/;
  const commands: Record<Command, () => void> = {
    bold: () => around('**'),
    italic: () => around('*'),
    code: () => around('`'),
    heading: () => {
      const { text } = view.state.doc.lineAt(view.state.selection.main.from);
      startLines(/^##\s/.test(text) ? '### ' : /^###\s/.test(text) ? '' : '## ', /^(#+\s)?/);
    },
    bullets: () => startLines('- ', LIST),
    numbers: () => startLines((line) => `${line}. `, LIST),
    quote: () => startLines('> ', /^(>\s?)?/),
    'code-block': () => around('```\n', '\n```'),
    undo: () => void undo(view),
    redo: () => void redo(view),
  };
  return {
    markdown: () => view.state.doc.toString(),
    run: (command) => {
      commands[command]();
      view.focus();
    },
    selected: () => ({}),
    setLink: (address) => {
      if (address !== undefined) {
        const { empty, from } = view.state.selection.main;
        if (empty) view.dispatch({ changes: { from, insert: `<${address}>` } });
        else around('[', `](${address})`);
      }
      view.focus();
    },
    addPicture: ({ address, alt }) => {
      view.dispatch(view.state.replaceSelection(`![${alt}](${address})`));
      view.focus();
    },
    describePicture: () => undefined,
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
