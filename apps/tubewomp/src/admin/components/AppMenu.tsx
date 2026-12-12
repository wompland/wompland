import type { MenuApp } from '../api.ts';
import { menuApps } from '../api.ts';
import { useLoad } from '../useLoad.ts';

/** A grid of every womp the person may use. The browser closes it on Escape or a click elsewhere. */
export function AppMenu() {
  const apps = useLoad(menuApps, 'apps');
  if (apps.state !== 'loaded' || apps.data.length === 0) return null;
  return (
    <>
      <button
        type="button"
        className="btn btn-square btn-ghost btn-sm"
        popoverTarget="app-menu"
        aria-label="WompLand apps"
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
        aria-label="WompLand apps"
        className="fixed inset-auto top-18 right-4 max-h-[calc(100vh-6rem)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto border-2 border-base-content bg-base-100 p-3 text-base-content"
      >
        <ul className="grid grid-cols-3 gap-1">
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
