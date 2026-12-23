/** Says that a form is on its way, and sends it once. OpmlWomp can take many seconds to answer. */
function showProgress(form: HTMLFormElement): void {
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]');
  if (button === null) return;
  const label = button.textContent;
  const note = form.querySelector('[data-progress-note]');
  form.addEventListener('submit', (event) => {
    // A disabled button would lose the focus.
    if (button.ariaDisabled === 'true') return event.preventDefault();
    button.ariaDisabled = 'true';
    button.textContent = form.dataset.progress ?? label;
    if (note !== null) note.textContent = 'Looking for a feed at that address…';
  });
  // The browser's back button can bring the page back as it was left.
  addEventListener('pageshow', () => {
    button.ariaDisabled = null;
    button.textContent = label;
    if (note !== null) note.textContent = '';
  });
}

document.querySelectorAll<HTMLFormElement>('form[data-progress]').forEach(showProgress);
