// The public site's origin, for absolute links: SITE_URL, default https://brand.wompland.com, no trailing slash.
export const SITE = (process.env.SITE_URL || 'https://brand.wompland.com').replace(/\/+$/, '');
