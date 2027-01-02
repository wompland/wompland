/**
 * Fills the header's app menu with the apps the person may use. The server draws the
 * rest of the menu, so without this script it still names the person and signs them out.
 */
async function fillAppMenu(): Promise<void> {
  const list = document.querySelector<HTMLElement>('[data-app-menu=apps]');
  if (list === null) return;
  const response = await fetch('/account/apps');
  // Someone who was signed out meanwhile is redirected to the sign-in page.
  if (!response.ok || response.redirected) return;
  list.innerHTML = await response.text();
  list.hidden = list.childElementCount === 0;
}

void fillAppMenu();
