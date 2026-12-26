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
}

export declare function siteAddress(): SiteAddress;
