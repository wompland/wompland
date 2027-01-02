import manifest from '../../package.json' with { type: 'json' };

/**
 * A file vite builds into /assets, under a URL that changes with each release, so
 * browsers fetch the new one instead of keeping the copy from before a deploy.
 */
export function assetUrl(file: string): string {
  return `/assets/${file}?v=${manifest.version}`;
}
