import { showUnsaved } from './messages.ts';
import { Outbox } from './outbox.ts';
import { announce, part } from './page.ts';
import { PostList } from './post-list.ts';
import { sendMarks } from './server.ts';
import { startShortcuts } from './shortcuts.ts';
import { startSidebar } from './sidebar.ts';
import { loadInOwnTimeZone } from './time-zone.ts';
import { keepUpToDate, watchForFirstPosts } from './updates.ts';

loadInOwnTimeZone();
startSidebar();
const outbox = new Outbox({ storage: localStorage, send: sendMarks, onChange: showUnsaved });
const posts = new PostList(outbox);
startShortcuts(posts);
keepUpToDate(posts, outbox);
watchForFirstPosts();
showWork(part('[data-refresh]'));
sendOnce(document.querySelector('[data-read-all]'));

part('[data-save-now]').addEventListener('click', () => void outbox.send());
for (const event of ['online', 'pageshow', 'focus'])
  addEventListener(event, () => void outbox.send());

const markedRead = document.querySelector('[data-message=marked-read]');
if (markedRead !== null) {
  announce(`${markedRead.querySelector('span')!.textContent} You can undo it.`);
  // Loading the page again later should not offer it again.
  const url = new URL(location.href);
  url.searchParams.delete('marked');
  history.replaceState(history.state, '', url);
}

/** A second “Mark all read” before the page comes back would leave nothing to undo. */
function sendOnce(form: HTMLElement | null): void {
  let sent = false;
  form?.addEventListener('submit', (event) => {
    if (sent) event.preventDefault();
    sent = true;
  });
  addEventListener('pageshow', () => (sent = false));
}

/** A refresh takes some seconds. The page that comes back after it starts without this. */
function showWork(form: HTMLElement): void {
  form.addEventListener('submit', () => {
    form.dataset.busy = '';
    announce('Refreshing');
  });
  addEventListener('pageshow', () => delete form.dataset.busy);
}
