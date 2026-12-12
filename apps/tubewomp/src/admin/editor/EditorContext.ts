import { createContext, useContext } from 'react';
import type { PipeIssue } from '../../core/analyze.ts';
import type { BlockId } from '../../core/pipe.ts';
import type { Ports } from '../../core/ports.ts';
import type { BlockProgress, BlockResult } from '../../core/run.ts';
import type { TransformerInfo } from '../api.ts';

/** What every block node needs to draw itself, beyond its own block. */
export interface EditorState {
  ports: Record<BlockId, Ports>;
  results: Record<BlockId, BlockResult>;
  /** How far each block has got, while the pipe runs. */
  progress: Record<BlockId, BlockProgress> | undefined;
  issues: PipeIssue[];
  transformers: Record<string, TransformerInfo>;
}

export const EditorContext = createContext<EditorState | null>(null);

export function useEditor(): EditorState {
  const state = useContext(EditorContext);
  if (state === null) throw new Error('useEditor must be used inside an EditorContext provider');
  return state;
}
