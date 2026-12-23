import type { Trouble } from './outbox.ts';
import { announce, part, plural } from './page.ts';

/** A change that is saved sooner than this is not worth a word. */
const PATIENCE_MS = 2_000;

let slow: ReturnType<typeof setTimeout> | undefined;

/** Says that changes are not saved yet, once that takes long, and that they are when it did. */
export function showUnsaved(waiting: number, trouble: Trouble | undefined): void {
  const message = part('[data-message=unsaved]');
  clearTimeout(slow);
  if (waiting === 0) {
    if (!message.hidden) announce('Your changes are saved.');
    message.hidden = true;
    return;
  }
  const show = () => {
    setText(part('[data-unsaved]'), unsavedText(waiting, trouble));
    part('[data-save-now]').hidden = trouble === 'signed-out';
    part('[data-sign-in]').hidden = trouble !== 'signed-out';
    message.hidden = false;
  };
  if (trouble === undefined && message.hidden) slow = setTimeout(show, PATIENCE_MS);
  else show();
}

function unsavedText(waiting: number, trouble: Trouble | undefined): string {
  const changes = plural(waiting, 'change');
  if (trouble === undefined) return `Saving ${changes}…`;
  if (trouble === 'signed-out')
    return `You are signed out. ${changes} will be saved after you sign in.`;
  return `ReaderWomp does not answer. ${changes} not saved yet, trying again.`;
}

/** The same text again would be read out again. */
function setText(place: HTMLElement, text: string): void {
  if (place.textContent !== text) place.textContent = text;
}
