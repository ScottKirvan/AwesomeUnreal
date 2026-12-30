/** A deployment of the site, each at its own address. */
export type SiteEnvironment = 'production' | 'staging';

export interface SiteAddress {
  /** Scheme and host, no trailing slash. */
  readonly origin: string;
  /** Path the app is served at, with leading and trailing slashes. */
  readonly appBase: string;
  /** Path the docs are served at, with leading and trailing slashes. */
  readonly docsBase: string;
  /** Absolute app address, ending in a slash. */
  readonly appUrl: string;
  /** Absolute docs address, ending in a slash. */
  readonly docsUrl: string;
  /** Cloudflare Web Analytics site token, or null when this environment isn't measured. */
  readonly webAnalyticsToken: string | null;
}

export declare const SITE_ENVIRONMENTS: readonly SiteEnvironment[];

/** SITE_ENV from `env` (process.env by default), or production when it is unset; throws on any other value. */
export declare function siteEnvironment(env?: Record<string, string | undefined>): SiteEnvironment;

/** The address of `environment`, by default the one siteEnvironment() selects; throws on an unknown one. */
export declare function siteAddress(environment?: SiteEnvironment): SiteAddress;
