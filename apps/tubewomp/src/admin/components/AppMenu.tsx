import type { MenuApp } from '../api.ts';
import { menuApps, signedInUser } from '../api.ts';
import { useLoad } from '../useLoad.ts';

/**
 * Every womp the person may use, then who is signed in and a way out. It shows
 * even when the apps do not load, because nothing else in the admin signs out.
 * The browser closes it on Escape or a click elsewhere.
 */
export function AppMenu() {
  const user = useLoad(signedInUser, 'me');
  const apps = useLoad(menuApps, 'apps');
  if (user.state !== 'loaded' || user.data === undefined) return null;
  return (
    <>
      <button
        type="button"
        className="btn btn-square btn-ghost btn-sm ml-auto"
        popoverTarget="app-menu"
        aria-label="Apps and account"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current" aria-hidden="true">
          {[4, 12, 20].flatMap((y) =>
            [4, 12, 20].map((x) => <circle key={`${x},${y}`} cx={x} cy={y} r="2" />),
          )}
        </svg>
      </button>
      <nav
        id="app-menu"
        popover="auto"
        aria-label="Apps and account"
        className="fixed inset-auto top-18 right-4 max-h-[calc(100vh-6rem)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto border-2 border-base-content bg-base-100 text-base-content"
      >
        {apps.state === 'loaded' && apps.data.length > 0 && (
          <ul className="grid grid-cols-3 gap-1 border-b-2 border-base-content p-3">
            {apps.data.map((app) => (
              <li key={app.url}>
                <a
                  href={app.url}
                  className="flex flex-col items-center gap-2 px-1 py-3 text-center text-small hover:bg-base-200"
                >
                  <AppLogo app={app} />
                  <span className="max-w-full break-words">{app.name}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center justify-between gap-4 px-4 py-3 text-small">
          <span className="min-w-0 break-words">{user.data.name ?? 'Signed in'}</span>
          <form method="post" action="/auth/logout">
            <button type="submit" className="btn btn-sm btn-outline border-base-content">
              Sign out
            </button>
          </form>
        </div>
      </nav>
    </>
  );
}

function AppLogo({ app }: { app: MenuApp }) {
  if (app.logo !== undefined) return <img className="h-12 w-12" src={app.logo} alt="" />;
  return (
    <span
      className="flex h-12 w-12 items-center justify-center bg-neutral text-xl font-bold text-neutral-content"
      aria-hidden="true"
    >
      {app.name.slice(0, 1).toUpperCase()}
    </span>
  );
}
