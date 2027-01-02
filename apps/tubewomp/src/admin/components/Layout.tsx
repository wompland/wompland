import type { ReactNode } from 'react';
import { href } from '../router.ts';
import { AppMenu } from './AppMenu.tsx';
import type { Route } from '../router.ts';

const SECTIONS = [
  { label: 'Pipes', route: { page: 'pipes' }, pages: ['pipes', 'editor', 'runs', 'delete'] },
  { label: 'Transformers', route: { page: 'transformers' }, pages: ['transformers'] },
] as const;

export function Layout({ route, children }: { route: Route; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-base-100 text-base-content">
      <header className="flex flex-wrap items-center gap-x-8 border-b-2 border-base-content px-4 py-2">
        <a href={href({ page: 'pipes' })} className="-ml-2 p-2 sm:ml-0">
          <img className="logo-light h-8 w-auto" src="/horizontal.svg" alt="TubeWomp" />
          <img className="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="TubeWomp" />
        </a>
        <nav className="order-last flex w-full gap-6 py-2 text-small sm:px-2 md:order-none md:w-auto">
          {SECTIONS.map((section) => {
            const current = (section.pages as readonly string[]).includes(route.page);
            return (
              <a
                key={section.label}
                href={href(section.route)}
                aria-current={current ? 'page' : undefined}
                className={current ? 'font-bold underline' : 'hover:underline'}
              >
                {section.label}
              </a>
            );
          })}
        </nav>
        <AppMenu />
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}
