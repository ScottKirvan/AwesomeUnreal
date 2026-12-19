import { describe, expect, it } from 'vitest';
import { parseFundingYaml } from '../src/lib/funding.js';

describe('parseFundingYaml', () => {
  it('parses github, ko_fi, patreon, and custom links from .github/FUNDING.yml', () => {
    const yaml = `
# Sponsorship platforms
github: [ScottKirvan, "OtherDev"]
ko_fi: scottkirvan
custom:
  - https://www.skvfx.com/sponsor
  - http://example.com/donate
`;
    expect(parseFundingYaml(yaml)).toEqual([
      { platform: 'github', url: 'https://github.com/sponsors/ScottKirvan' },
      { platform: 'github', url: 'https://github.com/sponsors/OtherDev' },
      { platform: 'ko_fi', url: 'https://ko-fi.com/scottkirvan' },
      { platform: 'custom', url: 'https://www.skvfx.com/sponsor' },
      { platform: 'custom', url: 'http://example.com/donate' },
    ]);
  });

  it('ignores non-http custom URLs and comments', () => {
    const yaml = `
github: # empty
custom: javascript:alert(1)
`;
    expect(parseFundingYaml(yaml)).toEqual([]);
  });
});
