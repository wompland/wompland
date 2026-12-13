import type { IncomingMessage } from 'node:http';
import type { Context, Next } from 'hono';
import type { WebSocketLike } from '@hono/node-server';
import type { WSContext } from 'hono/ws';

import { withoutNullish } from '../records.ts';
import type { FeedRecord } from '../types.ts';
import { isWebSocketHandshake } from './handshake.ts';

const OPEN = 1;

/** Clients only ever send `hello world`, so a larger frame is not one of ours. */
export const MAX_FRAME_BYTES = 1024;
/** Each open socket holds memory in a 512 MB container. */
export const MAX_SOCKETS = 1000;
/**
 * How much may wait in memory for one client to read. A client that keeps up has
 * nothing waiting, and a full hub of stalled ones holds about 64 MiB.
 */
export const MAX_BUFFERED_BYTES = 64 * 1024;
/**
 * The largest `updatedFeed` frame. Every client is sent the same frame, so one huge
 * feed record would otherwise cost its size times the number of clients.
 */
export const MAX_BROADCAST_BYTES = 16 * 1024;

/** The part of the `ws` socket that Hono's types leave out. */
interface RawSocket {
  readonly bufferedAmount: number;
  terminate(): void;
  /** `binary: false` keeps a shared buffer a text frame, which the clients expect. */
  send(data: Buffer, options: { binary: false }): void;
}

type Client = WSContext<WebSocketLike>;

/** `createApp` serves upgrades with a `ws` server, so every raw socket is one of its own. */
const rawSocket = (ws: Client) => ws.raw as RawSocket | undefined;

function isStalled(ws: Client): boolean {
  return (rawSocket(ws)?.bufferedAmount ?? 0) > MAX_BUFFERED_BYTES;
}

/** Long enough for any real title; the cap only matters for a hostile one. */
const MAX_FRAME_TITLE_LENGTH = 1000;

/**
 * Encoded once, so every client shares one buffer. A record too large for a frame is
 * sent with only what blogroll.js reads from the socket (feedUrl, whenUpdated and the
 * title), so a client always learns that the feed updated.
 */
function updatedFeedFrame(feed: FeedRecord): Buffer | undefined {
  const full = encodeFrame(withoutNullish(feed));
  if (full.byteLength <= MAX_BROADCAST_BYTES) return full;
  const minimal = encodeFrame({
    feedUrl: feed.feedUrl,
    title: feed.title.slice(0, MAX_FRAME_TITLE_LENGTH),
    ...(feed.whenUpdated === null ? {} : { whenUpdated: feed.whenUpdated }),
  });
  return minimal.byteLength <= MAX_BROADCAST_BYTES ? minimal : undefined;
}

function encodeFrame(record: object): Buffer {
  return Buffer.from(`updatedFeed\r${JSON.stringify(record)}`);
}

/** Every open `/_ws/` client. FeedLand sends every update to every client, so do we. */
export function createSocketHub(maxSockets = MAX_SOCKETS) {
  const clients = new Set<Client>();

  const broadcast = (feed: FeedRecord) => {
    const frame = updatedFeedFrame(feed);
    if (frame) for (const ws of clients) sendOrDrop(ws, frame);
  };

  /** A close handshake would wait on a client that is not reading, so that one is cut off. */
  const drop = (ws: Client) => {
    clients.delete(ws);
    rawSocket(ws)?.terminate();
  };

  const sendOrDrop = (ws: Client, frame: Buffer) => {
    if (ws.readyState !== OPEN) clients.delete(ws);
    else if (isStalled(ws)) drop(ws);
    else rawSocket(ws)?.send(frame, { binary: false });
  };

  return {
    broadcast,
    /** Runs ahead of the upgrade. Refuses a malformed handshake, and any once the hub is full. */
    admit: (c: Context, next: Next) => {
      const { incoming } = c.env as { incoming?: IncomingMessage };
      if (!isWebSocketHandshake(incoming)) return c.body(null, 400);
      return clients.size >= maxSockets ? c.text('Too many connections.', 503) : next();
    },
    /** The `upgradeWebSocket` handlers. Inbound messages (`hello world`) are ignored. */
    events: () => ({
      onOpen: (_event: Event, ws: Client) => void clients.add(ws),
      onClose: (_event: CloseEvent, ws: Client) => void clients.delete(ws),
      onError: (_event: Event, ws: Client) => void clients.delete(ws),
    }),
  };
}
