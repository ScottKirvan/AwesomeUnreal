export interface SiteHost {
  /** Scheme and host, no trailing slash. */
  readonly origin: string;
  /** Path the app is served at, with leading and trailing slashes. */
  readonly appBase: string;
  /** Path the docs are served at, with leading and trailing slashes. */
  readonly docsBase: string;
}

export interface SiteAddress extends SiteHost {
  readonly host: string;
  /** Absolute app address, ending in a slash. */
  readonly appUrl: string;
  /** Absolute docs address, ending in a slash. */
  readonly docsUrl: string;
}

export declare const SITE_HOSTS: Readonly<Record<'github-pages' | 'cloudflare', SiteHost>>;
export declare const DEFAULT_SITE_HOST: 'github-pages';
export declare function siteAddress(env?: Record<string, string | undefined>): SiteAddress;
