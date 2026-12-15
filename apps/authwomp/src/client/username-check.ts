/**
 * Checks a username as it is typed and when the field loses focus, says what
 * is wrong next to it, and keeps the form's button disabled until the server
 * says the username is free. The server checks again when the form is sent,
 * and the form works without this script.
 */

interface UsernameCheck {
  ok: boolean;
  message?: string;
}

const TYPING_PAUSE_MS = 400;

async function check(username: string): Promise<UsernameCheck> {
  const query = new URLSearchParams({ username }).toString();
  const response = await fetch(`/account/username-check?${query}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`The username check answered ${response.status}`);
  return (await response.json()) as UsernameCheck;
}

function watch(form: HTMLFormElement): void {
  const input = form.querySelector<HTMLInputElement>('input[name="username"]');
  const message = form.querySelector<HTMLElement>('[data-username-message]');
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (input === null || message === null || button === null) return;
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The last answer, so that leaving the field unchanged (as clicking the button does) keeps it. */
  let answered: { username: string; result: UsernameCheck } | undefined;

  const show = (result: UsernameCheck): void => {
    message.textContent = result.ok ? '' : (result.message ?? 'That username cannot be used.');
    button.disabled = !result.ok;
  };

  const run = async (): Promise<void> => {
    clearTimeout(timer);
    const username = input.value.trim();
    if (answered?.username === username) {
      show(answered.result);
      return;
    }
    const asked = ++latest;
    button.disabled = true;
    if (username === '') {
      message.textContent = '';
      return;
    }
    try {
      const result = await check(username);
      if (asked !== latest) return;
      answered = { username, result };
      show(result);
    } catch {
      // Leave it to the server, which checks again when the form is sent.
      if (asked === latest) button.disabled = false;
    }
  };

  input.addEventListener('input', () => {
    latest++;
    button.disabled = answered?.username !== input.value.trim() || !answered.result.ok;
    clearTimeout(timer);
    timer = setTimeout(() => void run(), TYPING_PAUSE_MS);
  });
  input.addEventListener('blur', () => void run());
  void run();
}

for (const form of document.querySelectorAll<HTMLFormElement>('[data-username-form]')) {
  watch(form);
}
