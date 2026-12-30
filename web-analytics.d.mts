import type { SiteEnvironment } from './site-address.d.mts';

/** Cloudflare Web Analytics' beacon script. */
export declare const WEB_ANALYTICS_BEACON: string;

/** The inline script that adds the beacon when a page is at `environment`'s address, or null when it has no token. */
export declare function webAnalyticsLoader(environment: SiteEnvironment): string | null;
