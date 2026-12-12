import { api, publishedPath } from './api.ts';
import { useLoad } from './useLoad.ts';

/** A link to where a publish block's output is served, once the owner is known. */
export function PublishedLink({ slug, className }: { slug: string; className: string }) {
  const owner = useLoad(api.currentOwner, 'owner');
  if (owner.state !== 'loaded') return null;
  const path = publishedPath(owner.data, slug);
  return (
    <a className={className} href={path} target="_blank" rel="noreferrer">
      {path}
    </a>
  );
}
