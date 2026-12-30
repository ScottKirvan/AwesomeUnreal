/**
 * Where each environment of the site is served. Every part of the build (app, docs,
 * catalog files, PWA config, Worker staging, workflows) reads its address from here, so a
 * move is a change to one value.
 */
const SITES = Object.freeze({
  production: Object.freeze({
    origin: 'https://awesomeunreal.scottkirvan.com',
    appBase: '/',
    docsBase: '/docs/',
    // Cloudflare Web Analytics site token; public, since the beacon carries it in the page.
    webAnalyticsToken: '85c5a9bb0ead49a3953b3b938b9a41ab',
  }),
  staging: Object.freeze({
    origin: 'https://staging.awesomeunreal.scottkirvan.com',
    appBase: '/',
    docsBase: '/docs/',
    webAnalyticsToken: null,
  }),
});

/** @type {readonly import('./site-address.d.mts').SiteEnvironment[]} */
export const SITE_ENVIRONMENTS = Object.freeze(
  /** @type {import('./site-address.d.mts').SiteEnvironment[]} */ (Object.keys(SITES)),
);

/**
 * @param {unknown} name
 * @returns {name is import('./site-address.d.mts').SiteEnvironment}
 */
function isSiteEnvironment(name) {
  return typeof name === 'string' && Object.hasOwn(SITES, name);
}

/**
 * The environment a build is for: SITE_ENV, or production when SITE_ENV is unset.
 * @param {Record<string, string | undefined>} [env]
 * @returns {import('./site-address.d.mts').SiteEnvironment}
 */
export function siteEnvironment(env = globalThis.process?.env ?? {}) {
  const name = env.SITE_ENV;
  if (name === undefined) return 'production';
  if (!isSiteEnvironment(name)) {
    throw new Error(`SITE_ENV is ${JSON.stringify(name)}; it must be one of: ${SITE_ENVIRONMENTS.join(', ')}`);
  }
  return name;
}

/**
 * @param {import('./site-address.d.mts').SiteEnvironment} [environment]
 * @returns {import('./site-address.d.mts').SiteAddress}
 */
export function siteAddress(environment = siteEnvironment()) {
  if (!isSiteEnvironment(environment)) {
    throw new Error(
      `Unknown site environment ${JSON.stringify(environment)}; it must be one of: ${SITE_ENVIRONMENTS.join(', ')}`,
    );
  }
  const { origin, appBase, docsBase, webAnalyticsToken } = SITES[environment];
  return {
    origin,
    appBase,
    docsBase,
    webAnalyticsToken,
    appUrl: new URL(appBase, origin).href,
    docsUrl: new URL(docsBase, origin).href,
  };
}
