import { describe, expect, it } from 'vitest';
import * as siteAddressModule from '../../site-address.mjs';
import { siteAddress } from '../../site-address.mjs';
import { docsHref } from '../src/lib/siteAddress.js';

describe('siteAddress', () => {
  it('then the app is at the root and the docs at /docs/ of awesomeunreal.scottkirvan.com', () => {
    expect(siteAddress()).toEqual({
      origin: 'https://awesomeunreal.scottkirvan.com',
      appBase: '/',
      docsBase: '/docs/',
      appUrl: 'https://awesomeunreal.scottkirvan.com/',
      docsUrl: 'https://awesomeunreal.scottkirvan.com/docs/',
    });
  });

  it('given SITE_HOST is set in the environment, then the address is still the Cloudflare one', () => {
    const before = process.env.SITE_HOST;
    process.env.SITE_HOST = 'github-pages';
    try {
      expect(siteAddress().origin).toBe('https://awesomeunreal.scottkirvan.com');
    } finally {
      if (before === undefined) delete process.env.SITE_HOST;
      else process.env.SITE_HOST = before;
    }
  });

  it('then it offers one address and no host selection', () => {
    expect(Object.keys(siteAddressModule)).toEqual(['siteAddress']);
  });

  it('then the origin has no trailing slash and the bases start and end with one', () => {
    const { origin, appBase, docsBase } = siteAddress();
    expect(origin).toMatch(/^https:\/\/[^/]+$/);
    expect(appBase).toMatch(/^\/(.*\/)?$/);
    expect(docsBase).toMatch(/^\/(.*\/)?$/);
  });
});

describe('docsHref', () => {
  it('then a docs page link is root-relative under /docs/', () => {
    expect(docsHref('privacy')).toBe('/docs/privacy');
    expect(docsHref('')).toBe('/docs/');
    expect(docsHref('code-review.html#how-the-review-works')).toBe(
      '/docs/code-review.html#how-the-review-works',
    );
  });
});
