import { siteAddress } from './site-address.mjs';

export const WEB_ANALYTICS_BEACON = 'https://static.cloudflareinsights.com/beacon.min.js';

/**
 * The inline script that adds Cloudflare Web Analytics' beacon, or null when the environment
 * has no site token. The same production build is also served by test servers and local
 * previews, so the beacon is added only when the page is at the environment's own address;
 * otherwise those page views would count as the site's.
 * @param {import('./site-address.d.mts').SiteEnvironment} environment
 * @returns {string | null}
 */
export function webAnalyticsLoader(environment) {
  const { origin, webAnalyticsToken } = siteAddress(environment);
  if (!webAnalyticsToken) return null;
  const beacon = JSON.stringify({ token: webAnalyticsToken });
  return [
    `if (location.origin === ${JSON.stringify(origin)}) {`,
    `  const beacon = document.createElement('script');`,
    `  beacon.type = 'module';`,
    `  beacon.src = ${JSON.stringify(WEB_ANALYTICS_BEACON)};`,
    `  beacon.dataset.cfBeacon = ${JSON.stringify(beacon)};`,
    `  document.body.append(beacon);`,
    `}`,
  ].join('\n');
}
