/** Where the beta page signs people in, and who it is to AuthWomp. */

export const issuer = new URL('https://auth.wompland.com');

/** The "WompLand homepage" client registered in AuthWomp. */
export const clientId = 'MqrfH4bbtO-a88Yq4APEOw';

/** The page itself, so the same code signs in on wompland.com and on localhost. */
export const redirectUri = new URL('/beta/', location.origin).href;

/** The AuthWomp groups that say how far someone has come: applied, then let in. */
export const applicantsGroup = 'Applicants';
export const testersGroup = 'Testers';
