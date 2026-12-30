import { describe, expect, it } from 'vitest';
import type { NewsItem } from '../src/lib/news.js';
import type { CatalogResource } from '../src/lib/types.js';
import {
  buildUndergroundEntries,
  formatPostedAt,
  parseReleasePleaseChangelog,
  splitBody,
  storedNewsItems,
} from '../src/lib/underground.js';

const CHANGELOG = `# Changelog

## [0.2.0](https://github.com/ScottKirvan/AwesomeUnreal/compare/v0.1.0...v0.2.0) (2026-12-22)


### Features

* add UE version presets ([#68](https://github.com/ScottKirvan/AwesomeUnreal/pull/68))


### Bug Fixes

* **stage3:** treat Lexicon knownValues as advisory ([#65](https://github.com/ScottKirvan/AwesomeUnreal/pull/65))

## [0.1.0](https://github.com/ScottKirvan/AwesomeUnreal/compare/v0.0.0...v0.1.0) (2026-12-21)


### Features

* add app 404 page ([#49](https://github.com/ScottKirvan/AwesomeUnreal/pull/49))
`;

function resource(overrides: Partial<CatalogResource>): CatalogResource {
  return {
    id: 'owner-plugin-abc123',
    subjectUrl: 'https://github.com/owner/plugin',
    name: 'Plugin',
    category: 'Tools',
    categorySlug: 'tools',
    description: 'A plugin.',
    sourceType: 'github',
    githubOwner: 'owner',
    githubRepo: 'plugin',
    githubStars: 0,
    githubForks: 0,
    lastPushedAt: null,
    repoCreatedAt: null,
    isArchived: false,
    license: null,
    headSha: null,
    topics: [],
    fundingLinks: [],
    ueVersions: [],
    upluginMeta: null,
    moduleType: 'unknown',
    hasBuildCs: false,
    aiReviewSummary: { status: 'stub', summary: null },
    readmeHtmlPath: null,
    updatedAt: '2026-12-27T00:00:00Z',
    enrichmentStatus: 'ok',
    ...overrides,
  } as CatalogResource;
}

const news: NewsItem = {
  id: 'n1',
  title: 'Unreal Engine 5.9 Released.',
  summary: 'The release is out.',
  section: 'official',
  sectionLabel: 'Official & Engine',
  source: 'Unreal Engine News',
  author: 'Epic Games',
  publishedAt: '2026-12-13',
  url: 'https://www.unrealengine.com/news/ue-5-9',
  hearts: 30,
};

describe('parseReleasePleaseChangelog', () => {
  it('given the release-please changelog, then each version has its date, link and grouped items as plain text', () => {
    expect(parseReleasePleaseChangelog(CHANGELOG)).toEqual([
      {
        version: '0.2.0',
        url: 'https://github.com/ScottKirvan/AwesomeUnreal/compare/v0.1.0...v0.2.0',
        date: '2026-12-22',
        sections: [
          { heading: 'Features', items: ['add UE version presets (#68)'] },
          { heading: 'Bug Fixes', items: ['stage3: treat Lexicon knownValues as advisory (#65)'] },
        ],
      },
      {
        version: '0.1.0',
        url: 'https://github.com/ScottKirvan/AwesomeUnreal/compare/v0.0.0...v0.1.0',
        date: '2026-12-21',
        sections: [{ heading: 'Features', items: ['add app 404 page (#49)'] }],
      },
    ]);
  });
});

describe('buildUndergroundEntries', () => {
  const base = '/app';
  const plugin = resource({
    name: 'Cool Plugin',
    latestRelease: {
      tagName: 'v2.0',
      name: 'Big release',
      publishedAt: '2026-12-20T10:00:00Z',
      url: 'https://github.com/owner/plugin/releases/tag/v2.0',
    },
    defaultBranchCommittedAt: '2026-12-25T08:30:00Z',
    lastPushedAt: '2026-12-26T00:00:00Z',
    codeReview: {
      scope: 'full',
      evaluatedAt: '2026-12-24T12:00:00Z',
      overallScore: 82,
      buckets: [
        { id: 'safety', label: 'Safety', score: 95, findings: [] },
        { id: 'quality', label: 'Code Quality', score: 70, findings: [] },
      ],
    } as unknown as CatalogResource['codeReview'],
  });
  const pushedOnly = resource({ id: 'other-thing-def456', name: 'Other', lastPushedAt: '2026-11-18T19:09:44Z' });
  const external = resource({ id: 'site-xyz', name: 'A Site', sourceType: 'external', githubOwner: undefined });

  const entries = buildUndergroundEntries({
    resources: [plugin, pushedOnly, external],
    newsItems: [news],
    changelog: parseReleasePleaseChangelog(CHANGELOG),
    base,
  });

  it('given site, plugin and news activity, then every change is listed newest first', () => {
    expect(entries.map((e) => `${e.kind}:${e.at}`)).toEqual([
      'update:2026-12-25T08:30:00Z',
      'review:2026-12-24T12:00:00Z',
      'site:2026-12-22',
      'site:2026-12-21',
      'release:2026-12-20T10:00:00Z',
      'news:2026-12-13',
      'update:2026-11-18T19:09:44Z',
    ]);
  });

  it('given a plugin release, then the entry names the plugin and tag and links to the release and the plugin page', () => {
    expect(entries.find((e) => e.kind === 'release')).toMatchObject({
      kindLabel: 'Plugin Release',
      title: 'Cool Plugin v2.0',
      body: ['Big release'],
      by: 'owner',
      href: 'https://github.com/owner/plugin/releases/tag/v2.0',
      links: [{ label: 'Cool Plugin', href: '/app/resources/owner-plugin-abc123/' }],
    });
  });

  it('given a code review, then the entry shows the overall and bucket scores', () => {
    expect(entries.find((e) => e.kind === 'review')).toMatchObject({
      kindLabel: 'Code Review',
      title: 'Cool Plugin scored 82/100',
      body: ['Safety 95 · Code Quality 70'],
      href: '/app/code-review/owner-plugin-abc123/',
      links: [{ label: 'Cool Plugin', href: '/app/resources/owner-plugin-abc123/' }],
    });
  });

  it('given a site release, then the entry lists its changes', () => {
    expect(entries.find((e) => e.kind === 'site')).toMatchObject({
      kindLabel: 'Site Update',
      title: 'AwesomeUnreal 0.2.0',
      body: [
        'Features: add UE version presets (#68)',
        'Bug Fixes: stage3: treat Lexicon knownValues as advisory (#65)',
      ],
      by: 'AwesomeUnreal',
      href: 'https://github.com/ScottKirvan/AwesomeUnreal/compare/v0.1.0...v0.2.0',
    });
  });

  it('given a news item, then the entry credits its author and source', () => {
    expect(entries.find((e) => e.kind === 'news')).toMatchObject({
      kindLabel: 'News',
      title: 'Unreal Engine 5.9 Released.',
      body: ['The release is out.'],
      by: 'Epic Games via Unreal Engine News',
      href: 'https://www.unrealengine.com/news/ue-5-9',
    });
  });

  it('given a resource with no release, commit, push or review, then it adds no entries', () => {
    expect(entries.some((e) => e.title.includes('A Site'))).toBe(false);
  });

  it('given a repo update with no recent commits, then the body is empty rather than the description', () => {
    expect(entries.find((e) => e.kind === 'update' && e.title === 'Cool Plugin')?.body).toEqual([]);
  });
});

describe('Underground bodies from enriched data', () => {
  const enriched = resource({
    name: 'Rich Plugin',
    latestRelease: {
      tagName: 'v3.1',
      name: 'v3.1',
      publishedAt: '2026-12-20T10:00:00Z',
      url: 'https://github.com/owner/plugin/releases/tag/v3.1',
      notes: [
        '## v3.1',
        '',
        '- Fixed a [crash](https://github.com/owner/plugin/issues/9) on load',
        '* **Added** UE 5.9 support',
        '<img src="https://example.com/shot.png" alt="shot">',
        '```',
        'code sample',
        '```',
        'Docs: https://owner.github.io/plugin/',
      ].join('\r\n'),
    },
    defaultBranchCommittedAt: '2026-12-25T08:30:00Z',
    recentCommits: [
      { sha: 'a1b2c3d', headline: 'Fix crash on load', committedAt: '2026-12-25T08:30:00Z', url: 'https://x/a1b2c3d' },
      { sha: 'e4f5a6b', headline: 'Add UE 5.9 support', committedAt: '2026-12-24T08:30:00Z', url: 'https://x/e4f5a6b' },
    ],
  });
  const [update, release] = buildUndergroundEntries({
    resources: [enriched],
    newsItems: [],
    changelog: [],
    base: '/app',
  });

  it('given a release with notes, then its body is the notes as plain text', () => {
    expect(release.body).toEqual([
      'v3.1',
      'Fixed a crash on load',
      'Added UE 5.9 support',
      'code sample',
      'Docs: https://owner.github.io/plugin/',
    ]);
  });

  it('given recent commits, then a repo update lists what changed, newest first', () => {
    expect(update.body).toEqual(['a1b2c3d Fix crash on load', 'e4f5a6b Add UE 5.9 support']);
  });
});

describe('storedNewsItems', () => {
  it('given a journal with every ranked item stored, then those are used', () => {
    expect(storedNewsItems({ items: [news], lead: news, featured: [], spotlight: [], sections: [] })).toEqual([news]);
  });

  it('given an older journal without items, then its picks are used once each and placeholders without a real link are skipped', () => {
    const placeholder = { ...news, id: 'tip', url: '#underground' };
    const journal = {
      lead: news,
      featured: [news],
      spotlight: [],
      moreFeatured: [],
      sections: [{ items: [news, placeholder] }],
    };
    expect(storedNewsItems(journal)).toEqual([news]);
  });
});

describe('submittedBy and release deduplication on Underground', () => {
  it('carries submittedBy onto release and update entries and skips release news duplicates', () => {
    const submitted = resource({
      id: 'sub-plugin',
      name: 'SubPlugin',
      latestRelease: {
        tagName: 'v1.0.0',
        name: 'v1.0.0',
        publishedAt: '2026-12-26T00:00:00Z',
        url: 'https://github.com/owner/sub/releases/tag/v1.0.0',
        notes: 'Initial release',
      },
      lastPushedAt: '2026-12-27T00:00:00Z',
      submittedBy: { did: 'did:plc:sub1', handle: 'alice.bsky.social', displayName: 'Alice' },
    });
    const releaseNews: NewsItem = {
      id: 'release:sub-plugin:v1.0.0',
      title: 'SubPlugin v1.0.0',
      summary: 'Initial release',
      section: 'releases',
      sectionLabel: 'Plugin Releases',
      source: 'GitHub Releases',
      author: 'owner',
      publishedAt: '2026-12-26',
      url: 'https://github.com/owner/sub/releases/tag/v1.0.0',
      hearts: 10,
    };
    const entries = buildUndergroundEntries({
      resources: [submitted],
      newsItems: [releaseNews, news],
      changelog: [],
      base: '',
    });
    expect(entries.filter((e) => e.kind === 'news').map((e) => e.id)).toEqual([`news:${news.url}`]);
    expect(entries.find((e) => e.kind === 'release')?.submittedBy).toEqual({
      did: 'did:plc:sub1',
      handle: 'alice.bsky.social',
      displayName: 'Alice',
    });
    expect(entries.find((e) => e.kind === 'update')?.submittedBy).toEqual({
      did: 'did:plc:sub1',
      handle: 'alice.bsky.social',
      displayName: 'Alice',
    });
  });
});

describe('formatPostedAt', () => {
  it('given a timestamp, then it shows the weekday, date and UTC time', () => {
    expect(formatPostedAt('2026-12-26T05:11:01Z')).toBe('Sat Dec 26, 2026 05:11 UTC');
  });

  it('given a date only, then it shows no time', () => {
    expect(formatPostedAt('2026-12-13')).toBe('Sun Dec 13, 2026');
  });
});

describe('splitBody', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

  it('given a body of up to three lines, then it is shown in full', () => {
    expect(splitBody(lines(3))).toEqual({ shown: lines(3), more: [] });
  });

  it('given a body longer than three lines, then the first three are shown and the rest are kept for "more…"', () => {
    expect(splitBody(lines(5))).toEqual({ shown: lines(3), more: ['line 4', 'line 5'] });
  });

  it('given no body, then nothing is shown', () => {
    expect(splitBody([])).toEqual({ shown: [], more: [] });
  });
});
