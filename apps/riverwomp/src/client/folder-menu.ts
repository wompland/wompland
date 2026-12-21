/** Closes the river page's folder menu on Escape or a click outside it. */
const menu = document.querySelector<HTMLDetailsElement>('[data-folder-menu]');

document.addEventListener('click', ({ target }) => {
  if (menu && !menu.contains(target as Node)) menu.open = false;
});

document.addEventListener('keydown', ({ key }) => {
  if (key !== 'Escape' || !menu?.open) return;
  const hadFocus = menu.contains(document.activeElement);
  menu.open = false;
  if (hadFocus) menu.querySelector('summary')?.focus();
});
