import { describe, expect, it } from 'vitest';
import { isYouTubeUrl, makeResourceId, normalizeSubjectUrl, parseGitHubRepo, slugify } from '../src/lib/url.js';

describe('normalizeSubjectUrl', () => {
  it('normalizes GitHub URLs to lowercase https without trailing slash, .git, query, or hash', () => {
    expect(normalizeSubjectUrl('HTTP://WWW.GitHub.COM/Foo/Bar.git/?tab=readme#top')).toBe(
      'https://github.com/Foo/Bar',
    );
  });

  it('preserves query parameters for non-GitHub URLs', () => {
    expect(normalizeSubjectUrl('https://Example.COM/watch?v=123')).toBe(
      'https://example.com/watch?v=123',
    );
  });

  it('strips trailing slashes on non-GitHub URLs without query', () => {
    expect(normalizeSubjectUrl('https://UnrealEngine.com/docs/')).toBe(
      'https://unrealengine.com/docs',
    );
  });
});

describe('parseGitHubRepo', () => {
  it('extracts owner and repo from canonical GitHub URL', () => {
    expect(parseGitHubRepo('https://github.com/insthync/awesome-unreal')).toEqual({
      owner: 'insthync',
      repo: 'awesome-unreal',
    });
  });

  it('returns null for non-GitHub URLs', () => {
    expect(parseGitHubRepo('https://docs.unrealengine.com')).toBeNull();
  });
});

describe('slugify & makeResourceId', () => {
  it('slugifies category names with slashes and ampersands', () => {
    expect(slugify('Anti Cheat / Cheat')).toBe('anti-cheat-cheat');
    expect(slugify('Build Tools & CI')).toBe('build-tools-and-ci');
  });

  it('generates deterministic unique IDs for resources', () => {
    const id1 = makeResourceId('https://github.com/Foo/Bar', 'Bar');
    const id2 = makeResourceId('https://github.com/Foo/Bar', 'Bar');
    expect(id1).toBe(id2);
    expect(id1).toMatch(/^foo-bar-[0-9a-f]{6}$/);
  });
});

describe('isYouTubeUrl', () => {
  it('matches YouTube watch, shortlink, shorts, live, and embed video URLs', () => {
    expect(isYouTubeUrl('https://www.youtube.com/watch?v=nPr1zaww7RE')).toBe(true);
    expect(isYouTubeUrl('https://m.youtube.com/watch?v=nPr1zaww7RE&t=12s')).toBe(true);
    expect(isYouTubeUrl('https://youtu.be/nPr1zaww7RE')).toBe(true);
    expect(isYouTubeUrl('https://www.youtube.com/shorts/7Ko3zXYA9T0')).toBe(true);
    expect(isYouTubeUrl('https://youtube.com/live/l0O31HLOTM0')).toBe(true);
    expect(isYouTubeUrl('https://www.youtube-nocookie.com/embed/nPr1zaww7RE')).toBe(true);
  });

  it('rejects non-video YouTube URLs, other hosts, and invalid inputs', () => {
    expect(isYouTubeUrl('https://www.youtube.com/@UnrealEngine')).toBe(false);
    expect(isYouTubeUrl('https://www.youtube.com/watch')).toBe(false);
    expect(isYouTubeUrl('https://youtu.be/')).toBe(false);
    expect(isYouTubeUrl('https://github.com/ScottKirvan/AwesomeUnreal')).toBe(false);
    expect(isYouTubeUrl('javascript:alert(1)')).toBe(false);
    expect(isYouTubeUrl('')).toBe(false);
    expect(isYouTubeUrl(null)).toBe(false);
  });
});
