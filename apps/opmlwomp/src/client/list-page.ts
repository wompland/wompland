/**
 * Makes the list page quicker to use. The page works without it: the choice of feeds
 * is then an ordinary box on the page, and the address is there to copy by hand.
 */

/** The server sends the dialog already open, which is not modal until a script says so. */
function openFeedChoice(): void {
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
  if (dialog === null) return;
  dialog.close();
  dialog.showModal();
  for (const link of dialog.querySelectorAll('[data-close]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      dialog.close();
    });
  }
}

/** Finding a feed can take several seconds, so the button says that it is under way. */
function showProgress(form: HTMLFormElement): void {
  const button = form.querySelector('button');
  if (button === null) return;
  const label = button.textContent;
  form.addEventListener('submit', () => {
    button.disabled = true;
    button.textContent = form.dataset.progress ?? label;
  });
  // The browser's back button can bring the page back as it was left.
  addEventListener('pageshow', () => {
    button.disabled = false;
    button.textContent = label;
  });
}

/** Browsers offer the clipboard only over https and on localhost. */
function offerCopy(button: HTMLButtonElement): void {
  if (!('clipboard' in navigator)) return;
  const label = button.textContent;
  button.hidden = false;
  button.addEventListener('click', () => {
    void navigator.clipboard.writeText(button.dataset.copy ?? '').then(
      () => {
        button.textContent = 'Copied';
        setTimeout(() => (button.textContent = label), 2000);
      },
      () => (button.hidden = true),
    );
  });
}

openFeedChoice();
document.querySelectorAll<HTMLFormElement>('form[data-progress]').forEach(showProgress);
document.querySelectorAll<HTMLButtonElement>('button[data-copy]').forEach(offerCopy);
