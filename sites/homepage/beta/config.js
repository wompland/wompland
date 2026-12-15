/** Where the beta page signs people in, and who it is to AuthWomp. */

export const issuer = new URL('https://auth.wompland.com');

/** The "WompLand homepage" client registered in AuthWomp. */
export const clientId = 'MqrfH4bbtO-a88Yq4APEOw';

/** The page itself, so the same code signs in on wompland.com and on localhost. */
export const redirectUri = new URL('/beta/', location.origin).href;

/** The AuthWomp groups that say how far someone has come: applied, then let in. */
export const applicantsGroup = 'Applicants';
export const testersGroup = 'Testers';

/**
 * Remembers in this browser how far someone has come, 'applied' or 'admitted', so the homepage
 * and the signed-out beta page can say so. The inline scripts in /index.html and
 * /beta/index.html read it before first paint.
 */
export const betaHintKey = 'wompland.beta';
