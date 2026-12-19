import type { MenuApp, SignedInUser } from '@wompland/oidc-client';

/**
 * Fills the header's app menu with every womp the person may use and who is signed
 * in. The button shows once there is someone to name, even when the apps do not
 * load, because nothing else on the page signs out. With sign-in off, there is no button.
 */
async function fillAppMenu(): Promise<void> {
  const button = document.querySelector<HTMLElement>('[data-app-menu=button]');
  const name = document.querySelector<HTMLElement>('[data-app-menu=name]');
  const list = document.querySelector<HTMLElement>('[data-app-menu=apps]');
  if (button === null || name === null || list === null) return;
  const apps = getJson<{ apps: MenuApp[] }>('/auth/apps');
  const user = await getJson<SignedInUser>('/auth/me');
  if (user === undefined) return;
  name.textContent = user.name ?? 'Signed in';
  button.hidden = false;
  const entries = (await apps)?.apps ?? [];
  list.replaceChildren(...entries.map(appEntry));
  list.hidden = entries.length === 0;
}

/** The answer, or undefined when the request failed or was refused. */
async function getJson<T>(path: string): Promise<T | undefined> {
  try {
    const response = await fetch(path);
    return response.ok ? ((await response.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}

function appEntry(app: MenuApp): HTMLElement {
  const link = create(
    'a',
    'flex flex-col items-center gap-2 px-1 py-3 text-center text-small hover:bg-base-200',
    app.logo === undefined ? initial(app) : logo(app.logo),
    create('span', 'max-w-full break-words', app.name),
  );
  link.href = app.url;
  return create('li', '', link);
}

function logo(url: string): HTMLElement {
  const image = create('img', 'h-12 w-12');
  image.src = url;
  image.alt = '';
  return image;
}

function initial(app: MenuApp): HTMLElement {
  const tile = create(
    'span',
    'flex h-12 w-12 items-center justify-center bg-neutral text-xl font-bold text-neutral-content',
    app.name.slice(0, 1).toUpperCase(),
  );
  tile.ariaHidden = 'true';
  return tile;
}

function create<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  className: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children);
  return element;
}

void fillAppMenu();
