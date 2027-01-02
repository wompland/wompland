import type { MenuApp, SignedInUser } from '@wompland/oidc-client';

/**
 * Fills the header's app menu with every womp the person may use and who is signed
 * in. The button shows once there is someone to name, even when the apps do not
 * load, because nothing else on the page signs out. Where the page has a link to sign
 * in, someone the womp could sign in sees it, and it brings them back here. With
 * sign-in off, there is neither.
 */
async function fillAppMenu(): Promise<void> {
  const button = document.querySelector<HTMLElement>('[data-app-menu=button]');
  const name = document.querySelector<HTMLElement>('[data-app-menu=name]');
  const list = document.querySelector<HTMLElement>('[data-app-menu=apps]');
  const signIn = document.querySelector<HTMLAnchorElement>('[data-app-menu=sign-in]');
  if (button === null || name === null || list === null) return;
  const apps = getJson<{ apps: MenuApp[] }>('/auth/apps');
  const me = await get('/auth/me');
  if (me?.status === 401 && signIn !== null) showSignIn(signIn);
  const user = await jsonOf<SignedInUser>(me);
  if (user === undefined) return;
  name.textContent = user.name ?? 'Signed in';
  button.hidden = false;
  const entries = (await apps)?.apps ?? [];
  list.replaceChildren(...entries.map(appEntry));
  list.hidden = entries.length === 0;
}

function showSignIn(link: HTMLAnchorElement): void {
  const here = location.pathname + location.search;
  link.href = `/auth/login?return_to=${encodeURIComponent(here)}`;
  link.hidden = false;
}

async function getJson<T>(path: string): Promise<T | undefined> {
  return jsonOf<T>(await get(path));
}

async function jsonOf<T>(response: Response | undefined): Promise<T | undefined> {
  try {
    return response?.ok ? ((await response.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** The answer, or undefined when the request failed on the way. */
async function get(path: string): Promise<Response | undefined> {
  try {
    return await fetch(path);
  } catch {
    return undefined;
  }
}

function appEntry(app: MenuApp): HTMLElement {
  const link = create(
    'a',
    'flex flex-col items-center gap-2 py-3 text-center text-small hover:bg-base-200',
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
