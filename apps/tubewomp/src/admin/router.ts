import { useSyncExternalStore } from 'react';

export type Route =
  | { page: 'pipes' }
  | { page: 'editor'; pipeId: string }
  | { page: 'runs'; pipeId: string }
  | { page: 'delete'; pipeId: string }
  | { page: 'transformers' };

/** Routes live in the URL hash, so the server serves one index.html for the whole admin. */
export function parseRoute(hash: string): Route {
  const [first, id, last] = hash.replace(/^#\/?/, '').split('/');
  if (first === 'transformers') return { page: 'transformers' };
  if (first === 'pipes' && id !== undefined && last === 'runs') return { page: 'runs', pipeId: id };
  if (first === 'pipes' && id !== undefined && last === 'delete')
    return { page: 'delete', pipeId: id };
  if (first === 'pipes' && id !== undefined) return { page: 'editor', pipeId: id };
  return { page: 'pipes' };
}

export function href(route: Route): string {
  switch (route.page) {
    case 'pipes':
      return '#/';
    case 'transformers':
      return '#/transformers';
    case 'editor':
      return `#/pipes/${route.pipeId}`;
    case 'runs':
      return `#/pipes/${route.pipeId}/runs`;
    case 'delete':
      return `#/pipes/${route.pipeId}/delete`;
  }
}

export function navigate(route: Route): void {
  window.location.hash = href(route);
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}
