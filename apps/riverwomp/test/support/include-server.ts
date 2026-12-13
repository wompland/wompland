/** What the test server answers for one path. */
export interface Reply {
  status: number;
  body?: string;
  etag?: string;
  type?: string;
  /** Answered only once the test releases it. */
  held?: boolean;
}

export const RSS =
  '<?xml version="1.0"?><rss version="2.0"><channel><title>F</title><item><guid>1</guid></item></channel></rss>';

/** Closed after each answer, so no idle keep-alive socket races Node's timeout on CI. */
export function responseHeaders(type = 'application/xml', etag?: string) {
  const headers = { 'content-type': type, connection: 'close' };
  return etag === undefined ? headers : { ...headers, etag };
}
