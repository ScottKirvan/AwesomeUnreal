import { describe, expect, it } from 'vitest';
import { SITE_HOSTS, siteAddress } from '../../site-address.mjs';
import { docsHref } from '../src/lib/siteAddress.js';

describe('siteAddress', () => {
  it('given no SITE_HOST, then it is the GitHub Pages address the live site uses today', () => {
    expect(siteAddress({})).toEqual({
      host: 'github-pages',
      origin: 'https://scottkirvan.github.io',
      appBase: '/AwesomeUnreal/app/',
      docsBase: '/AwesomeUnreal/',
      appUrl: 'https://scottkirvan.github.io/AwesomeUnreal/app/',
      docsUrl: 'https://scottkirvan.github.io/AwesomeUnreal/',
    });
  });

  it('given SITE_HOST=cloudflare, then the app is at the root and the docs at /docs/ of the new address', () => {
    expect(siteAddress({ SITE_HOST: 'cloudflare' })).toEqual({
      host: 'cloudflare',
      origin: 'https://awesomeunreal.scottkirvan.com',
      appBase: '/',
      docsBase: '/docs/',
      appUrl: 'https://awesomeunreal.scottkirvan.com/',
      docsUrl: 'https://awesomeunreal.scottkirvan.com/docs/',
    });
  });

  it('given an unknown SITE_HOST, then it throws and names the known hosts', () => {
    expect(() => siteAddress({ SITE_HOST: 'netlify' })).toThrow(/github-pages, cloudflare/);
  });

  it('given a name inherited from Object.prototype, then it is not taken for a host', () => {
    expect(() => siteAddress({ SITE_HOST: 'toString' })).toThrow(/not a known host/);
  });

  it.each(Object.entries(SITE_HOSTS))(
    'given the %s host, then its origin has no trailing slash and its bases start and end with one',
    (_name, host) => {
      expect(host.origin).toMatch(/^https:\/\/[^/]+$/);
      expect(host.appBase).toMatch(/^\/(.*\/)?$/);
      expect(host.docsBase).toMatch(/^\/(.*\/)?$/);
    },
  );
});

describe('docsHref', () => {
  it('given the default host, then a docs page link is root-relative under /AwesomeUnreal/', () => {
    expect(docsHref('privacy', siteAddress({}))).toBe('/AwesomeUnreal/privacy');
    expect(docsHref('', siteAddress({}))).toBe('/AwesomeUnreal/');
  });

  it('given the Cloudflare host, then a docs page link is under /docs/', () => {
    const cloudflare = siteAddress({ SITE_HOST: 'cloudflare' });
    expect(docsHref('code-review.html#how-the-review-works', cloudflare)).toBe(
      '/docs/code-review.html#how-the-review-works',
    );
  });
});
