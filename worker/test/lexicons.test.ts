import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  buildNsid,
  DEFAULT_LEXICON_NAMESPACE,
  getAllLexiconSchemas,
  getLexiconNsids,
  getLexiconSchema,
  graphemeLength,
  isValidDatetime,
  isValidUri,
  LEXICON_NAMES,
  LEXICON_NAMESPACE,
  LEXICON_NSIDS,
  parseNsid,
  utf8ByteLength,
  validateByNsid,
  validateRecord,
  type AuthorMetaRecord,
  type FeedRecord,
  type ProfileRecord,
  type ReviewRecord,
  type StackRecord,
  type WatchRecord,
} from '../src/lexicons/index.js';

const NOW = '2026-12-20T00:00:00Z';
const VALID_URL = 'https://github.com/scottkirvan/awesome-unreal';

describe('ATProto Lexicon namespace & schemas', () => {
  it('defaults to org.awesomeunreal and allows swapping namespace in one place', () => {
    expect(LEXICON_NAMESPACE).toBe('org.awesomeunreal');
    expect(DEFAULT_LEXICON_NAMESPACE).toBe('org.awesomeunreal');
    expect(LEXICON_NSIDS.review).toBe('org.awesomeunreal.review');

    const customNsids = getLexiconNsids('com.example.unreal');
    expect(customNsids).toEqual({
      review: 'com.example.unreal.review',
      stack: 'com.example.unreal.stack',
      profile: 'com.example.unreal.profile',
      watch: 'com.example.unreal.watch',
      feed: 'com.example.unreal.feed',
      authorMeta: 'com.example.unreal.authorMeta',
    });

    expect(buildNsid('stack', 'dev.awesomeunreal')).toBe('dev.awesomeunreal.stack');
    expect(parseNsid('dev.awesomeunreal.stack', 'dev.awesomeunreal')).toBe('stack');
    expect(parseNsid('org.awesomeunreal.stack', 'dev.awesomeunreal')).toBeNull();
    expect(parseNsid('org.awesomeunreal.unknown')).toBeNull();
    expect(() => buildNsid('review', 'invalid')).toThrow();
  });

  it('loads all 6 Lexicon v1 schemas with expected keys and parameterized IDs', () => {
    const schemas = getAllLexiconSchemas();
    expect(Object.keys(schemas)).toEqual([...LEXICON_NAMES]);

    for (const name of LEXICON_NAMES) {
      expect(schemas[name].lexicon).toBe(1);
      expect(schemas[name].id).toBe(`org.awesomeunreal.${name}`);
      expect(schemas[name].defs.main.type).toBe('record');
    }

    expect(schemas.profile.defs.main.key).toBe('literal:self');
    expect(schemas.review.defs.main.key).toBe('tid');
    expect(getLexiconSchema('review', 'com.example').id).toBe('com.example.review');
  });

  it('exposes accurate TypeScript record types', () => {
    expectTypeOf<ReviewRecord['subjectUrl']>().toEqualTypeOf<string>();
    expectTypeOf<StackRecord['items']>().toEqualTypeOf<Array<{ subjectUrl: string; note?: string }>>();
    expectTypeOf<ProfileRecord['profileSource']>().toEqualTypeOf<
      'custom' | 'bsky' | 'github' | undefined
    >();
    expectTypeOf<WatchRecord['subjectUrl']>().toEqualTypeOf<string>();
    expectTypeOf<FeedRecord['query']['moduleType']>().toEqualTypeOf<
      'runtime' | 'editor' | 'all' | undefined
    >();
    expectTypeOf<AuthorMetaRecord['updatedAt']>().toEqualTypeOf<string>();
  });
});

describe('Lexicon v1 primitive & format validators', () => {
  it('measures UTF-8 byte length and grapheme cluster length accurately', () => {
    // Family ZWJ emoji: 1 grapheme cluster, 25 UTF-8 bytes
    const family = '👨‍👩‍👧‍👦';
    expect(graphemeLength(family)).toBe(1);
    expect(utf8ByteLength(family)).toBe(25);

    // Combining acute accent: 1 grapheme, 3 UTF-8 bytes
    const accented = 'e\u0301';
    expect(graphemeLength(accented)).toBe(1);
    expect(utf8ByteLength(accented)).toBe(3);
  });

  it('validates URIs strictly', () => {
    expect(isValidUri('https://github.com/foo/bar')).toBe(true);
    expect(isValidUri('http://localhost:8787/api')).toBe(true);
    expect(isValidUri('')).toBe(false);
    expect(isValidUri('/relative/path')).toBe(false);
    expect(isValidUri('https://example.com/has space')).toBe(false);
    expect(isValidUri('not-a-uri')).toBe(false);
  });

  it('validates RFC 3339 datetimes strictly', () => {
    expect(isValidDatetime('2026-12-20T00:00:00Z')).toBe(true);
    expect(isValidDatetime('2026-12-20T12:34:56.789+02:00')).toBe(true);
    expect(isValidDatetime('2024-02-29T10:00:00Z')).toBe(true);
    expect(isValidDatetime('2025-02-29T10:00:00Z')).toBe(false);
    expect(isValidDatetime('2026-02-30T10:00:00Z')).toBe(false);
    expect(isValidDatetime('2026-13-01T10:00:00Z')).toBe(false);
    expect(isValidDatetime('2026-12-20T25:00:00Z')).toBe(false);
    expect(isValidDatetime('2026-12-20')).toBe(false);
    expect(isValidDatetime('2026-12-20T00:00:00')).toBe(false);
  });
});

describe('Lexicon v1 constraint enforcement', () => {
  it('enforces required fields on root and nested ref objects', () => {
    const missingRoot = validateRecord('review', { rating: 5 });
    expect(missingRoot.ok).toBe(false);
    if (!missingRoot.ok) {
      expect(missingRoot.errors.map((e) => e.path)).toEqual(['subjectUrl', 'createdAt']);
    }

    const missingNested = validateRecord('review', {
      subjectUrl: VALID_URL,
      createdAt: NOW,
      compatibility: { ueVersion: '5.7' },
    });
    expect(missingNested.ok).toBe(false);
    if (!missingNested.ok) {
      expect(missingNested.errors[0].path).toBe('compatibility.status');
    }
  });

  it('enforces maxLength (UTF-8 bytes) and maxGraphemes separately', () => {
    // 101 ASCII graphemes -> fails maxGraphemes: 100 (even though 101 <= 300 bytes)
    const tooManyGraphemes = validateRecord('review', {
      subjectUrl: VALID_URL,
      createdAt: NOW,
      title: 'a'.repeat(101),
    });
    expect(tooManyGraphemes.ok).toBe(false);
    if (!tooManyGraphemes.ok) {
      expect(tooManyGraphemes.errors[0].path).toBe('title');
      expect(tooManyGraphemes.errors[0].message).toContain('maxGraphemes');
    }

    // 13 family emojis: 13 graphemes (<= 100), but 13 * 25 = 325 UTF-8 bytes (> maxLength 300)
    const tooManyBytes = validateRecord('review', {
      subjectUrl: VALID_URL,
      createdAt: NOW,
      title: '👨‍👩‍👧‍👦'.repeat(13),
    });
    expect(tooManyBytes.ok).toBe(false);
    if (!tooManyBytes.ok) {
      expect(tooManyBytes.errors[0].path).toBe('title');
      expect(tooManyBytes.errors[0].message).toContain('maxLength');
    }

    // Exactly at boundary: 100 ASCII chars passes
    const exactBoundary = validateRecord('review', {
      subjectUrl: VALID_URL,
      createdAt: NOW,
      title: 'a'.repeat(100),
    });
    expect(exactBoundary.ok).toBe(true);
  });

  it('enforces integer type and minimum/maximum bounds', () => {
    expect(
      validateRecord('review', { subjectUrl: VALID_URL, createdAt: NOW, rating: 0 }).ok,
    ).toBe(false);
    expect(
      validateRecord('review', { subjectUrl: VALID_URL, createdAt: NOW, rating: 6 }).ok,
    ).toBe(false);
    expect(
      validateRecord('review', { subjectUrl: VALID_URL, createdAt: NOW, rating: 3.5 }).ok,
    ).toBe(false);
    expect(
      validateRecord('review', { subjectUrl: VALID_URL, createdAt: NOW, rating: 1 }).ok,
    ).toBe(true);
    expect(
      validateRecord('review', { subjectUrl: VALID_URL, createdAt: NOW, rating: 5 }).ok,
    ).toBe(true);
  });

  it('treats knownValues as advisory so new platforms or link types do not break validation', () => {
    const customPlatformReview = validateRecord('review', {
      subjectUrl: VALID_URL,
      compatibility: {
        ueVersion: '5.9',
        status: 'works',
        platform: 'VisionOS',
      },
      createdAt: NOW,
    });
    expect(customPlatformReview.ok).toBe(true);

    const customLinkProfile = validateRecord('profile', {
      links: [{ platform: 'patreon', url: 'https://patreon.com/example' }],
    });
    expect(customLinkProfile.ok).toBe(true);
  });

  it('enforces array maxLength', () => {
    const tooManyMedia = validateRecord('authorMeta', {
      subjectUrl: VALID_URL,
      updatedAt: NOW,
      media: Array.from({ length: 6 }, (_, i) => ({
        url: `https://example.com/img-${i}.webp`,
      })),
    });
    expect(tooManyMedia.ok).toBe(false);
    if (!tooManyMedia.ok) {
      expect(tooManyMedia.errors[0].path).toBe('media');
    }
  });

  it('validates profile ueVersions array and item bounds', () => {
    expect(
      validateRecord('profile', { ueVersions: ['5.7', '5.6', '4.27'] }).ok,
    ).toBe(true);

    const tooManyVersions = validateRecord('profile', {
      ueVersions: Array.from({ length: 21 }, (_, i) => `5.${i}`),
    });
    expect(tooManyVersions.ok).toBe(false);
    if (!tooManyVersions.ok) {
      expect(tooManyVersions.errors[0].path).toBe('ueVersions');
    }

    const tooLongVersion = validateRecord('profile', {
      ueVersions: ['v'.repeat(33)],
    });
    expect(tooLongVersion.ok).toBe(false);
    if (!tooLongVersion.ok) {
      expect(tooLongVersion.errors[0].path).toBe('ueVersions[0]');
    }
  });

  it('validates $type when present and supports validateByNsid', () => {
    const valid = validateByNsid('org.awesomeunreal.watch', {
      $type: 'org.awesomeunreal.watch',
      subjectUrl: VALID_URL,
      createdAt: NOW,
    });
    expect(valid.ok).toBe(true);

    const wrongType = validateByNsid('org.awesomeunreal.watch', {
      $type: 'org.awesomeunreal.review',
      subjectUrl: VALID_URL,
      createdAt: NOW,
    });
    expect(wrongType.ok).toBe(false);

    const unknownNsid = validateByNsid('org.awesomeunreal.nonexistent', {});
    expect(unknownNsid.ok).toBe(false);
  });
});
