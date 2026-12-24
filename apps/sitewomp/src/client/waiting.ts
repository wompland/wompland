const CHECK_EVERY_MS = 1000;
/** Text from a build cannot have this in it, because its quotes are escaped. */
const WAITING = 'data-waiting="true"';

/** Shows the page again when something it waits for is done. The list of sites can wait for several. */
async function showWhenDone(): Promise<void> {
  const waits = document.querySelectorAll('[data-waiting]').length;
  while (await isWaitingFor(waits)) await delay(CHECK_EVERY_MS);
  location.reload();
}

/** Asks for this page in the background. A server that is away for a moment is no answer. */
async function isWaitingFor(waits: number): Promise<boolean> {
  try {
    const response = await fetch(location.href, { cache: 'no-store' });
    if (response.status >= 500) return true;
    return response.ok && (await response.text()).split(WAITING).length > waits;
  } catch {
    return true;
  }
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

void showWhenDone();
