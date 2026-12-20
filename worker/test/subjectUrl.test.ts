import { describe, expect, it } from 'vitest';
import { normalizeSubjectUrl } from '../src/lexicons/index.js';

describe('normalizeSubjectUrl', () => {
  it('given a mixed-case GitHub URL with trailing slash, then it normalizes to lowercase https://github.com without trailing slash', () => {
    expect(normalizeSubjectUrl('https://github.com/Foo/Bar/')).toBe('https://github.com/foo/bar');
    expect(normalizeSubjectUrl('http://github.com/foo/bar/')).toBe('https://github.com/foo/bar');
    expect(normalizeSubjectUrl('HTTP://WWW.GITHUB.COM/Foo/Bar///')).toBe(
      'https://github.com/foo/bar',
    );
  });

  it('given a GitHub URL with .git suffix, query string, and hash fragment, then all are stripped', () => {
    expect(normalizeSubjectUrl('https://github.com/ScottKirvan/awesome-unreal.git')).toBe(
      'https://github.com/scottkirvan/awesome-unreal',
    );
    expect(normalizeSubjectUrl('https://github.com/ScottKirvan/Awesome-Unreal.GIT/')).toBe(
      'https://github.com/scottkirvan/awesome-unreal',
    );
    expect(
      normalizeSubjectUrl('https://github.com/Foo/Bar?tab=readme-ov-file#installation'),
    ).toBe('https://github.com/foo/bar');
  });

  it('given leading/trailing whitespace around a valid URL, then it trims before normalizing', () => {
    expect(normalizeSubjectUrl('  https://github.com/Foo/Bar/  ')).toBe(
      'https://github.com/foo/bar',
    );
  });

  it('given a non-GitHub URL, then scheme and host are lowercased while preserving path case', () => {
    expect(normalizeSubjectUrl('HTTPS://GitLab.com/UnrealTeam/MyPlugin.git/')).toBe(
      'https://gitlab.com/UnrealTeam/MyPlugin',
    );
    expect(normalizeSubjectUrl('https://Example.COM/')).toBe('https://example.com');
  });

  it('given a non-GitHub tool URL with query and hash, then query is stripped by default unless preserveQuery is true', () => {
    expect(normalizeSubjectUrl('https://tools.example.com/plugin?id=42#docs')).toBe(
      'https://tools.example.com/plugin',
    );
    expect(
      normalizeSubjectUrl('https://tools.example.com/plugin?id=42#docs', { preserveQuery: true }),
    ).toBe('https://tools.example.com/plugin?id=42');
  });

  it('given a GitHub URL with preserveQuery: true, then query is still stripped', () => {
    expect(
      normalizeSubjectUrl('https://github.com/Foo/Bar?ref=123', { preserveQuery: true }),
    ).toBe('https://github.com/foo/bar');
  });

  it('given default ports on http/https URLs, then URL normalization omits them', () => {
    expect(normalizeSubjectUrl('https://github.com:443/Foo/Bar')).toBe(
      'https://github.com/foo/bar',
    );
    expect(normalizeSubjectUrl('http://example.com:80/Tool/')).toBe('http://example.com/Tool');
    expect(normalizeSubjectUrl('https://example.com:8443/Tool/')).toBe(
      'https://example.com:8443/Tool',
    );
  });

  it('given invalid, empty, relative, credentialed, or non-http(s) URLs, then it throws', () => {
    expect(() => normalizeSubjectUrl('')).toThrow();
    expect(() => normalizeSubjectUrl('   ')).toThrow();
    expect(() => normalizeSubjectUrl('/relative/path')).toThrow();
    expect(() => normalizeSubjectUrl('not a url')).toThrow();
    expect(() => normalizeSubjectUrl('javascript:alert(1)')).toThrow();
    expect(() => normalizeSubjectUrl('ftp://example.com/file')).toThrow();
    expect(() => normalizeSubjectUrl('https://user:pass@github.com/foo/bar')).toThrow();
  });
});
