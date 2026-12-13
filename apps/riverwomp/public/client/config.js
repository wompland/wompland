// @ts-check
/** An element's attributes, checked once when it connects. */

const DEFAULT_MAX_TITLE_LENGTH = 60;

/**
 * @typedef {object} Config
 * @property {string} opml
 * @property {string} server  ends in `/`, the form the API paths resolve against
 * @property {string} socket
 * @property {number} maxTitleLength
 */

/**
 * Returns the message to show instead when the attributes are unusable.
 *
 * @param {Element} element
 * @param {string} moduleUrl  where the module was loaded from: the default server
 * @returns {Config | string}
 */
export function readConfig(element, moduleUrl) {
  const opml = element.getAttribute('opml');
  if (!opml) return `This ${element.localName} has no opml attribute, so there is nothing to show.`;
  const server = serverUrl(element.getAttribute('server') ?? new URL('/', moduleUrl).href);
  if (!server) return 'The server attribute is not an http(s) URL.';
  const socket = parseUrl(element.getAttribute('socket') ?? defaultSocket(server), ['ws:', 'wss:']);
  if (!socket) return 'The socket attribute is not a ws(s) URL.';
  return {
    opml,
    server: server.href,
    socket: socket.href,
    maxTitleLength: positiveInteger(element.getAttribute('max-title-length')),
  };
}

/** @param {string} value */
function serverUrl(value) {
  const server = parseUrl(value, ['http:', 'https:']);
  if (server && !server.pathname.endsWith('/')) server.pathname += '/';
  return server;
}

/** @param {URL} server */
function defaultSocket(server) {
  return `${server.protocol === 'https:' ? 'wss:' : 'ws:'}//${server.host}/_ws/`;
}

/** @param {string | null} value */
function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : DEFAULT_MAX_TITLE_LENGTH;
}

/**
 * @param {string} value
 * @param {string[]} protocols
 */
function parseUrl(value, protocols) {
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}
