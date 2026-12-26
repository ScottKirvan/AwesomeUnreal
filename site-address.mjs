/**
 * Where the site is served. Every part of the build (app, docs, catalog files, PWA
 * config, Worker staging, workflows) reads its address from here, so a move is a change
 * to one value.
 */
const SITE = Object.freeze({
  origin: 'https://awesomeunreal.scottkirvan.com',
  appBase: '/',
  docsBase: '/docs/',
});

/** @returns {import('./site-address.d.mts').SiteAddress} */
export function siteAddress() {
  const { origin, appBase, docsBase } = SITE;
  return {
    origin,
    appBase,
    docsBase,
    appUrl: new URL(appBase, origin).href,
    docsUrl: new URL(docsBase, origin).href,
  };
}
