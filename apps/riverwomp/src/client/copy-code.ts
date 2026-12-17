/**
 * Gives each code block in a `[data-copyable]` region a Copy button. The page adds no
 * button itself, so without this script there is none that does nothing. Where the
 * browser refuses the clipboard, as it does outside https, the button selects the
 * code for the reader to copy.
 */
const MESSAGE_MS = 4000;

function addCopyButton(pre: HTMLPreElement): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-sm btn-outline border-base-content';
  button.textContent = 'Copy';
  const status = document.createElement('span');
  status.className = 'text-small';
  status.setAttribute('role', 'status');
  const bar = document.createElement('div');
  bar.className = 'flex items-center justify-end gap-3';
  bar.append(status, button);
  pre.before(bar);
  button.addEventListener('click', () => void copy(pre, status));
}

async function copy(pre: HTMLPreElement, status: HTMLElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(pre.textContent ?? '');
    show(status, 'Copied');
  } catch {
    select(pre);
    show(status, 'Selected. Press Ctrl+C or ⌘C to copy.');
  }
}

/** Each click starts the message's time over. */
const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function show(status: HTMLElement, message: string): void {
  status.textContent = message;
  clearTimeout(timers.get(status));
  timers.set(
    status,
    setTimeout(() => (status.textContent = ''), MESSAGE_MS),
  );
}

function select(pre: HTMLPreElement): void {
  const range = document.createRange();
  range.selectNodeContents(pre);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

document.querySelectorAll<HTMLPreElement>('[data-copyable] pre').forEach(addCopyButton);
