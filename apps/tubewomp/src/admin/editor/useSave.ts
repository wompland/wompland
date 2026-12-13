import { useState } from 'react';
import type { PipeDraft } from '../../core/pipe.ts';
import { api } from '../api.ts';

export interface SaveState {
  saving: boolean;
  /** Whether the draft differs from what was last saved. */
  dirty: boolean;
  /** Saves the draft. Throws when the server refuses it or cannot be reached. */
  save: () => Promise<void>;
}

/** Saves the draft when asked. The first draft is the pipe as it was loaded. */
export function useSave(pipeId: string, draft: PipeDraft): SaveState {
  const current = JSON.stringify(draft);
  const [saved, setSaved] = useState(current);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api.updatePipe(pipeId, draft);
      setSaved(current);
    } finally {
      setSaving(false);
    }
  }

  return { saving, dirty: current !== saved, save };
}
