import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as siteAddressModule from '../../site-address.mjs';
import { SITE_ENVIRONMENTS, siteAddress, siteEnvironment } from '../../site-address.mjs';
import { docsHref } from '../src/lib/siteAddress.js';

const PRODUCTION = {
  origin: 'https://awesomeunreal.scottkirvan.com',
  appBase: '/',
  docsBase: '/docs/',
  appUrl: 'https://awesomeunreal.scottkirvan.com/',
  docsUrl: 'https://awesomeunreal.scottkirvan.com/docs/',
  webAnalyticsToken: '85c5a9bb0ead49a3953b3b938b9a41ab',
};

const STAGING = {
  origin: 'https://staging.awesomeunreal.scottkirvan.com',
  appBase: '/',
  docsBase: '/docs/',
  appUrl: 'https://staging.awesomeunreal.scottkirvan.com/',
  docsUrl: 'https://staging.awesomeunreal.scottkirvan.com/docs/',
  webAnalyticsToken: null,
};

function withEnv(name: string, value: string | undefined, run: () => void) {
  const before = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    run();
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

describe('siteAddress', () => {
  let siteEnvBefore: string | undefined;
  beforeEach(() => {
    siteEnvBefore = process.env.SITE_ENV;
    delete process.env.SITE_ENV;
  });
  afterEach(() => {
    if (siteEnvBefore === undefined) delete process.env.SITE_ENV;
    else process.env.SITE_ENV = siteEnvBefore;
  });

  it('given no environment is selected, then it is production: the app at the root and the docs at /docs/ of awesomeunreal.scottkirvan.com', () => {
    expect(siteAddress()).toEqual(PRODUCTION);
    expect(siteAddress('production')).toEqual(PRODUCTION);
  });

  it("given production, then it has the Cloudflare Web Analytics site token, and staging has none, so staging never counts as production's traffic", () => {
    expect(siteAddress('production').webAnalyticsToken).toBe('85c5a9bb0ead49a3953b3b938b9a41ab');
    expect(siteAddress('staging').webAnalyticsToken).toBeNull();
  });

  it('given staging, then the app and docs are at the same paths of staging.awesomeunreal.scottkirvan.com', () => {
    expect(siteAddress('staging')).toEqual(STAGING);
  });

  it('given SITE_ENV=staging in the environment, then the default address is the staging one', () => {
    withEnv('SITE_ENV', 'staging', () => expect(siteAddress()).toEqual(STAGING));
  });

  it('given SITE_ENV=production in the environment, then the default address is the production one', () => {
    withEnv('SITE_ENV', 'production', () => expect(siteAddress()).toEqual(PRODUCTION));
  });

  it.each(['prod', 'Staging', '', ' staging'])(
    'given SITE_ENV=%j, then building fails, naming the environments it accepts',
    (value) => {
      withEnv('SITE_ENV', value, () => {
        expect(() => siteAddress()).toThrow(/SITE_ENV.*production.*staging/);
      });
    },
  );

  it.each([['prod'], [''], [{ SITE_HOST: 'cloudflare' }], [null]])(
    'given the unknown environment %j, then it throws instead of falling back to production',
    (environment) => {
      expect(() => siteAddress(environment as never)).toThrow(/production.*staging/);
    },
  );

  it('given SITE_HOST is set in the environment, then it is ignored', () => {
    withEnv('SITE_HOST', 'github-pages', () => {
      expect(siteAddress().origin).toBe(PRODUCTION.origin);
    });
  });

  it('then it offers exactly the production and staging environments', () => {
    expect(SITE_ENVIRONMENTS).toEqual(['production', 'staging']);
    expect(Object.keys(siteAddressModule).sort()).toEqual(['SITE_ENVIRONMENTS', 'siteAddress', 'siteEnvironment']);
  });

  it.each(['production', 'staging'] as const)(
    'given %s, then the origin has no trailing slash and the bases start and end with one',
    (environment) => {
      const { origin, appBase, docsBase } = siteAddress(environment);
      expect(origin).toMatch(/^https:\/\/[^/]+$/);
      expect(appBase).toMatch(/^\/(.*\/)?$/);
      expect(docsBase).toMatch(/^\/(.*\/)?$/);
    },
  );

  it('then each environment has its own host', () => {
    const hosts = SITE_ENVIRONMENTS.map((e) => new URL(siteAddress(e).origin).hostname);
    expect(new Set(hosts).size).toBe(hosts.length);
  });
});

describe('siteEnvironment', () => {
  it('given no SITE_ENV, then it is production', () => {
    expect(siteEnvironment({})).toBe('production');
  });

  it.each(['production', 'staging'])('given SITE_ENV=%s, then it is that environment', (value) => {
    expect(siteEnvironment({ SITE_ENV: value })).toBe(value);
  });

  it.each(['prod', '', 'STAGING', 'toString', '__proto__'])('given SITE_ENV=%j, then it throws', (value) => {
    expect(() => siteEnvironment({ SITE_ENV: value })).toThrow(/SITE_ENV.*production.*staging/);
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
