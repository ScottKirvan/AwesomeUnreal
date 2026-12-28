import { describe, expect, it } from 'vitest';
import { contributorsMaintainerFirst } from '../src/lib/contributors.js';

describe('contributorsMaintainerFirst', () => {
  const contributors = [
    { login: 'Alice', avatarUrl: 'https://a.png', contributions: 40 },
    { login: 'owner', avatarUrl: 'https://o.png', contributions: 10 },
    { login: 'dependabot[bot]', avatarUrl: null, contributions: 3, isBot: true },
  ];

  it('given the maintainer among the contributors, then they are moved first and marked as maintainer', () => {
    const { people, bots } = contributorsMaintainerFirst({ githubOwner: 'Owner', contributors });
    expect(people.map((p) => [p.login, p.isMaintainer])).toEqual([
      ['owner', true],
      ['Alice', false],
    ]);
    expect(bots.map((b) => b.login)).toEqual(['dependabot[bot]']);
  });

  it('given a maintainer who is not a contributor, such as an organisation, then they are still listed first', () => {
    const { people } = contributorsMaintainerFirst({ githubOwner: 'SomeOrg', contributors });
    expect(people[0]).toEqual({ login: 'SomeOrg', avatarUrl: null, contributions: null, isMaintainer: true });
    expect(people.map((p) => p.login)).toEqual(['SomeOrg', 'Alice', 'owner']);
  });

  it('given other people have contributed, then the contributors card is shown', () => {
    expect(contributorsMaintainerFirst({ githubOwner: 'Owner', contributors }).showCard).toBe(true);
  });

  it('given the maintainer is the only person who contributed, then the contributors card is hidden', () => {
    const solo = [
      { login: 'owner', avatarUrl: null, contributions: 10 },
      { login: 'dependabot[bot]', avatarUrl: null, contributions: 3, isBot: true },
    ];
    expect(contributorsMaintainerFirst({ githubOwner: 'Owner', contributors: solo }).showCard).toBe(false);
    expect(contributorsMaintainerFirst({ githubOwner: 'Owner', contributors: [] }).showCard).toBe(false);
  });

  it('given no GitHub owner, then contributors keep their order', () => {
    const { people } = contributorsMaintainerFirst({ contributors });
    expect(people.map((p) => p.login)).toEqual(['Alice', 'owner']);
  });
});
