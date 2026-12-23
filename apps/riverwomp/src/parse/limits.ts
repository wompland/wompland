/**
 * The most River keeps of each field it reads from a feed or a list. The parser
 * applies every one of these, so each field River stores has a known largest size
 * and no code that reads stored rows needs a bound of its own. Lengths count UTF-16
 * code units, and U+0000 is removed from all text first.
 *
 * | Field                                     | Limit        | Past the limit            |
 * | ----------------------------------------- | ------------ | ------------------------- |
 * | Items in one fetch                        | 200          | the newest are kept       |
 * | Title of an item, feed or list outline    | 1,000        | cut, with an ellipsis     |
 * | Authors of an item, together              | 200          | cut, with an ellipsis     |
 * | Description of a feed or list outline     | 4,000        | cut, with an ellipsis     |
 * | Title of a list's folder                  | 200          | cut, with an ellipsis     |
 * | Item description or full text, read       | 4,000,000    | cut, then sanitized       |
 * | Item description or full text, kept       | 131,072      | its text kept, escaped,   |
 * |                                           |              | and cut to the limit      |
 * | Guid                                      | 1,024        | `sha256:` and its hex     |
 * | Any URL: link, enclosure, hub, self,      | 8,192        | left out; a list outline  |
 * | cloud, htmlUrl, xmlUrl, include           |              | without its xmlUrl is too |
 * | Enclosure MIME type                       | 255          | left out                  |
 * | `source:markdown`, `source:outline` JSON  | 262,144      | left out                  |
 * | `source:outline` depth and nodes          | 32 and 1,000 | cut                       |
 * | Value in a list's `<head>`                | 8,192        | left out                  |
 * | Error message stored for a feed, list or  | 1,000        | cut, with an ellipsis     |
 * | push registration                         |              |                           |
 *
 * Plain-text titles and descriptions are escaped after they are cut, which can make
 * them at most six times longer.
 */
/** River keeps 30 days, so this bounds a hostile feed without losing real items. */
export const MAX_ITEMS_PER_FEED = 200;
/** Every feed list and websocket broadcast carries titles and feed descriptions. */
export const MAX_TITLE_LENGTH = 1_000;
export const MAX_DESCRIPTION_LENGTH = 4_000;
export const MAX_AUTHOR_LENGTH = 200;
/** A folder's title is in its address, and stored with each feed in the folder. */
export const MAX_FOLDER_TITLE_LENGTH = 200;
/** The largest real post seen was 2.4 MB of markup, and a whole feed is 4 MB by default. */
export const MAX_HTML_LENGTH = 4_000_000;
/**
 * The most of a description's sanitized markup River keeps. The largest real one
 * stored was 61 KB and the average under 2 KB. Characters, as for every limit here:
 * stored as UTF-8 a description is at most three times this many bytes, and as JSON
 * at most six times.
 */
export const MAX_STORED_HTML_LENGTH = 128 * 1024;
/**
 * A longer guid is stored as a hash of the whole value, so the item keeps one stable
 * identity. Real guids are URLs or tags well under this.
 */
export const MAX_GUID_LENGTH = 1_024;
/** Browsers and servers commonly refuse URLs past 8 KB, so a longer one is no link. */
export const MAX_URL_LENGTH = 8_192;
/** RFC 6838 allows 127 characters for each of type and subtype. */
export const MAX_MIME_TYPE_LENGTH = 255;
/**
 * Characters of markdown, or of an outline as JSON, that River keeps and renders. The
 * render is synchronous, and its time grows in step with this.
 */
export const MAX_SOURCE_FIELD_LENGTH = 256 * 1024;
/** Levels kept below an item's top outline node. Drummer posts nest a few deep. */
export const MAX_OUTLINE_DEPTH = 32;
/** Nodes kept from one item's outline, counted in document order. */
export const MAX_OUTLINE_NODES = 1_000;
export const MAX_HEAD_VALUE_LENGTH = 8_192;
/**
 * A parse error can quote the document, such as its root element's name, and feed
 * lists and polls read every feed's error. Real messages are a line long.
 */
export const MAX_ERROR_LENGTH = 1_000;

/** An error message as River stores it: at most {@link MAX_ERROR_LENGTH} characters. */
export const storedError = (message: string): string =>
  message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH - 1)}…` : message;

/** `text` without U+0000, which SQLite's text functions read as the end of a string. */
export const withoutNul = (text: string): string => text.replaceAll('\0', '');
