import { all } from './dom.ts';

const CHECK_EVERY_MS = 1000;

/** As `statusOf` in src/ui/admin.ts gives it. */
interface LiveStatus {
  state: string;
  text: string;
}

/** Says when the last save is live, without showing the page again. */
export async function followLiveStatus(): Promise<void> {
  const [element] = all('[data-live-status]');
  const link = element?.querySelector('a');
  if (!element || !link) return;
  while (element.dataset.state === 'busy') {
    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
    try {
      const response = await fetch(element.dataset.liveStatus ?? '', { cache: 'no-store' });
      if (!response.ok) continue;
      const { state, text } = (await response.json()) as LiveStatus;
      if (state === 'busy') continue;
      element.dataset.state = state;
      link.textContent = text;
    } catch {
      // A server that is away for a moment is no answer.
    }
  }
}
