/**
 * Where the site is served. Every part of the build (app, docs, catalog files, PWA
 * config, Worker staging, workflows) reads its address from here, so a move is a change
 * to one value. `SITE_HOST` selects the host per build; unset means GitHub Pages.
 */
export const SITE_HOSTS = Object.freeze({
  'github-pages': Object.freeze({
    origin: 'https://scottkirvan.github.io',
    appBase: '/AwesomeUnreal/app/',
    docsBase: '/AwesomeUnreal/',
  }),
  cloudflare: Object.freeze({
    origin: 'https://awesomeunreal.scottkirvan.com',
    appBase: '/',
    docsBase: '/docs/',
  }),
});

export const DEFAULT_SITE_HOST = 'github-pages';

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {import('./site-address.d.mts').SiteAddress}
 */
export function siteAddress(env = process.env) {
  const host = env.SITE_HOST || DEFAULT_SITE_HOST;
  if (!Object.hasOwn(SITE_HOSTS, host)) {
    throw new Error(
      `SITE_HOST="${host}" is not a known host; use one of: ${Object.keys(SITE_HOSTS).join(', ')}`,
    );
  }
  const { origin, appBase, docsBase } = SITE_HOSTS[/** @type {keyof typeof SITE_HOSTS} */ (host)];
  return {
    host,
    origin,
    appBase,
    docsBase,
    appUrl: new URL(appBase, origin).href,
    docsUrl: new URL(docsBase, origin).href,
  };
}
