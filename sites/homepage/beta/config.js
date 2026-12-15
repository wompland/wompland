/** Where the beta page signs people in, and who it is to AuthWomp. */

export const issuer = new URL('https://auth.wompland.com');

/** Set this to the id AuthWomp shows after an admin registers the "WompLand homepage" client. */
export const clientId = 'REPLACE_WITH_HOMEPAGE_CLIENT_ID';

/** The page itself, so the same code signs in on wompland.com and on localhost. */
export const redirectUri = new URL('/beta/', location.origin).href;
