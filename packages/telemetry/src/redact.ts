const URLS = /\bhttps?:\/\/[^\s"'<>]+/gi;
const EMAILS = /[^\s@<>"'(),;:/=]+@[^\s@<>"'(),;:/=]+\.[a-z]{2,}/gi;

/**
 * Takes out what must not be kept in logs: email addresses, and the parts of
 * URLs that can carry credentials, which are the query string, the fragment,
 * and the user name and password.
 */
export function redact(text: string): string {
  return text.replace(URLS, redactUrl).replace(EMAILS, '<email>');
}

function redactUrl(text: string): string {
  const url = URL.parse(text);
  if (url === null) return '<url>';
  if (url.search + url.hash + url.username + url.password === '') return text;
  return url.origin + url.pathname + (url.search === '' ? '' : '?…');
}
