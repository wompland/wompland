import type { Url } from '@wompland/domain';

import type { LoadDocument } from './document.ts';

/**
 * What a YouTube address leads to. A channel's page names its feed the way any site
 * does, but a video's page and a playlist's do not.
 */
export type YouTubeSource =
  { kind: 'feed'; url: Url } | { kind: 'channel'; url: Url } | { kind: 'video'; url: Url };

const ORIGIN = 'https://www.youtube.com';
const HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'www.youtube-nocookie.com',
]);

/** Where the feed is to be found for a YouTube address, or nothing for any other address. */
export function youtubeSources(address: Url): YouTubeSource[] {
  const url = new URL(address);
  const [first = '', second = ''] = url.pathname.split('/').filter(Boolean);
  if (url.hostname === 'youtu.be') return videoSources(first, url);
  if (!HOSTS.has(url.hostname)) return [];
  if (first.startsWith('@')) return [{ kind: 'channel', url: `${ORIGIN}/${first}` as Url }];
  switch (first) {
    case 'channel':
      return [{ kind: 'feed', url: feedUrl('channel_id', second) }];
    case 'c':
    case 'user':
      return [{ kind: 'channel', url: `${ORIGIN}/${first}/${second}` as Url }];
    case 'playlist':
      return playlistSources(url);
    case 'watch':
      return videoSources(url.searchParams.get('v') ?? '', url);
    case 'shorts':
    case 'live':
    case 'embed':
    case 'v':
      return videoSources(second, url);
    default:
      return [];
  }
}

/** A video watched from a playlist leads to both its channel and that playlist. */
function videoSources(videoId: string, url: URL): YouTubeSource[] {
  if (videoId === '') return playlistSources(url);
  const watch = `${ORIGIN}/watch?v=${encodeURIComponent(videoId)}` as Url;
  return [{ kind: 'video', url: watch }, ...playlistSources(url)];
}

/** Mixes (`RD…`) are made up for each viewer, so nobody means to follow one. */
function playlistSources(url: URL): YouTubeSource[] {
  const list = url.searchParams.get('list') ?? '';
  if (list === '' || list.startsWith('RD')) return [];
  return [{ kind: 'feed', url: feedUrl('playlist_id', list) }];
}

function feedUrl(parameter: 'channel_id' | 'playlist_id', id: string): Url {
  return `${ORIGIN}/feeds/videos.xml?${parameter}=${encodeURIComponent(id)}` as Url;
}

/**
 * The channel that made a video. YouTube's oEmbed service names it, except for a video
 * that may not be embedded; then the video's own page does. A channel id found anywhere
 * else on that page may be one of the channels it recommends.
 */
export async function channelOfVideo(video: Url, load: LoadDocument): Promise<YouTubeSource> {
  const oembed = await load(`${ORIGIN}/oembed?format=json&url=${encodeURIComponent(video)}` as Url);
  const author = oembed.ok ? authorUrl(oembed.body) : undefined;
  if (author !== undefined) return { kind: 'channel', url: author };
  const id = /"externalChannelId":"(UC[\w-]+)"/.exec((await load(video)).body)?.[1];
  if (id === undefined) throw new Error(`No channel named for ${video}`);
  return { kind: 'feed', url: feedUrl('channel_id', id) };
}

function authorUrl(oembed: string): Url | undefined {
  const { author_url: url } = JSON.parse(oembed) as { author_url?: unknown };
  return typeof url === 'string' && url.startsWith(`${ORIGIN}/`) ? (url as Url) : undefined;
}
