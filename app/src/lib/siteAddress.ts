import { siteAddress, type SiteAddress } from '../../../site-address.mjs';

// Root-relative: the app and docs share an origin on every host, so the link needs no
// host name and resolves on whichever one serves the page.
export function docsHref(page: string, address: SiteAddress = siteAddress()): string {
  return address.docsBase + page;
}
