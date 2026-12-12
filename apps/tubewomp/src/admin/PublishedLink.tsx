import { publishedPath } from '../core/published-path.ts';
import { api } from './api.ts';
import { useLoad } from './useLoad.ts';

/** A link to where a publish block's output is served, once the owner's public name is known. */
export function PublishedLink({ slug, className }: { slug: string; className: string }) {
  const publicName = useLoad(api.currentPublicName, 'public-name');
  if (publicName.state !== 'loaded') return null;
  const path = publishedPath(publicName.data, slug);
  return (
    <a className={className} href={path} target="_blank" rel="noreferrer">
      {path}
    </a>
  );
}
