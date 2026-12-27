import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  characterCount,
  fallbackPreview,
  githubRepository,
  isSubmissionConfig,
  isSubmissionPreview,
  joinLines,
  lengthProblem,
  previewRequestUrl,
  SUBMISSION_LIMITS,
  submissionOutcome,
  submissionPayload,
} from '../src/lib/submissionForm.js';

describe('SUBMISSION_LIMITS', () => {
  it('then a name is at most 100 characters, a description at most 300 and a URL at most 2048', () => {
    expect(SUBMISSION_LIMITS).toEqual({ name: 100, description: 300, url: 2048 });
  });
});

describe('characterCount', () => {
  it('given text with surrounding spaces, then they are not counted, as the API trims them', () => {
    expect(characterCount('  Ropes.  ')).toBe(6);
  });

  it('given emoji and other characters outside the Basic Multilingual Plane, then each counts once', () => {
    expect(characterCount('😀😀')).toBe(2);
    expect('😀😀'.length).toBe(4);
  });
});

describe('lengthProblem', () => {
  it('given a description of exactly 300 characters, emoji included, then there is no problem', () => {
    expect(lengthProblem('description', '😀'.repeat(300))).toBe('');
  });

  it('given a description of 301 characters, then the problem names the field, the limit and the length', () => {
    expect(lengthProblem('description', 'd'.repeat(301))).toBe('Description must be at most 300 characters (now 301).');
  });

  it('given a name over 100 characters, then the problem names the name', () => {
    expect(lengthProblem('name', 'n'.repeat(101))).toBe('Name must be at most 100 characters (now 101).');
  });
});

describe('submissionPayload', () => {
  it('given filled fields and a token, then it is the API body with text trimmed', () => {
    expect(
      submissionPayload({ name: ' Rope ', url: ' https://github.com/a/rope ', category: 'AI', description: ' Ropes. ' }, 'tok'),
    ).toEqual({ name: 'Rope', url: 'https://github.com/a/rope', category: 'AI', description: 'Ropes.', turnstileToken: 'tok' });
  });

  it('given a description over several lines, then its line breaks are single spaces', () => {
    const fields = { name: 'Rope', url: 'https://example.com/rope', category: 'AI', description: 'Ropes\r\nand\n\nchains.\n' };
    expect(submissionPayload(fields, 'tok').description).toBe('Ropes and chains.');
  });
});

describe('joinLines', () => {
  it.each([
    ['a line feed', 'a\nb'],
    ['a carriage return and line feed', 'a\r\nb'],
    ['a lone carriage return', 'a\rb'],
    ['a blank line between paragraphs', 'a\n\nb'],
    ['spaces around a line break', 'a  \n  b'],
    ['a Unicode line separator', 'a\u2028b'],
    ['a Unicode paragraph separator', 'a\u2029b'],
  ])('given %s, then it becomes one space', (_label, text) => {
    expect(joinLines(text)).toBe('a b');
  });

  it('given one line, then it is unchanged, spaces included', () => {
    expect(joinLines('  one  line  ')).toBe('  one  line  ');
  });
});

describe('githubRepository', () => {
  it.each([
    ['https://github.com/Owner/Rope-Physics', { owner: 'Owner', repo: 'Rope-Physics' }],
    ['  http://www.GitHub.com/Owner/Rope.Physics.git/  ', { owner: 'Owner', repo: 'Rope.Physics' }],
    ['https://github.com/owner/repo?tab=readme#top', { owner: 'owner', repo: 'repo' }],
    ['https://github.com/a-b/c_d', { owner: 'a-b', repo: 'c_d' }],
  ])('given %s, then it is that repository, spelled as typed', (url, repository) => {
    expect(githubRepository(url)).toEqual(repository);
  });

  it.each([
    'https://github.com/owner',
    'https://github.com/owner/repo/tree/main/Plugins/Rope',
    'https://gitlab.com/owner/repo',
    'https://github.com.example.com/owner/repo',
    'ftp://github.com/owner/repo',
    'https://github.com/own%20er/repo',
    'not a url',
    '',
  ])('given %s, then it is not a GitHub repository URL', (url) => {
    expect(githubRepository(url)).toBeNull();
  });
});

describe('fallbackPreview', () => {
  it('given a GitHub repository URL, then the name is its repository segment as typed, with no description', () => {
    expect(fallbackPreview('https://github.com/Owner/Rope-Physics.git')).toEqual({ nameSource: 'url_path', name: 'Rope-Physics', description: '' });
  });

  it('given any other URL, then the submitter names it', () => {
    expect(fallbackPreview('https://example.com/rope')).toEqual({ nameSource: 'submitter', name: null, description: '' });
  });
});

describe('previewRequestUrl', () => {
  it('given a URL, then it is the preview endpoint with the URL as its one parameter', () => {
    expect(previewRequestUrl('https://github.com/a/b?x=1&y=2')).toBe(
      '/api/submissions/preview?url=https%3A%2F%2Fgithub.com%2Fa%2Fb%3Fx%3D1%26y%3D2',
    );
  });
});

describe('isSubmissionPreview', () => {
  it.each([
    [{ nameSource: 'github', name: 'Rope', description: 'Ropes.' }, true],
    [{ nameSource: 'url_path', name: 'Rope', description: '' }, true],
    [{ nameSource: 'submitter', name: null, description: '' }, true],
    [{ nameSource: 'github', name: null, description: '' }, false],
    [{ nameSource: 'submitter', name: 'Typed', description: '' }, false],
    [{ nameSource: 'other', name: 'Rope', description: '' }, false],
    [{ nameSource: 'github', name: 'Rope' }, false],
    [null, false],
  ])('given %j, then it is %s', (value, expected) => {
    expect(isSubmissionPreview(value)).toBe(expected);
  });
});

describe('submissionOutcome', () => {
  it('given a 201 with an id and status, then it is received', () => {
    expect(submissionOutcome(201, { id: 'abc', status: 'received' })).toEqual({ ok: true, id: 'abc', status: 'received' });
  });

  it("given a refusal naming a field, then it carries the API's message and field", () => {
    expect(submissionOutcome(400, { error: 'invalid_field', field: 'url', message: 'url is required' })).toEqual({
      ok: false, message: 'url is required', field: 'url',
    });
  });

  it('given a refusal without a body, then the message names the HTTP status', () => {
    expect(submissionOutcome(502, null)).toEqual({ ok: false, message: 'The submission failed (HTTP 502). Try again later.' });
  });
});

describe('isSubmissionConfig', () => {
  it('given the config endpoint body, then it is accepted, and anything else is not', () => {
    expect(isSubmissionConfig({ turnstileSiteKey: 'k', accepting: true })).toBe(true);
    expect(isSubmissionConfig({ turnstileSiteKey: 'k' })).toBe(false);
    expect(isSubmissionConfig(null)).toBe(false);
  });
});

describe('the submit links', () => {
  const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), 'utf8');

  it.each(['src/layouts/Layout.astro', 'src/pages/404.astro'])(
    'given %s, then it links to the in-app form, not the Data Fork Issue Form',
    (file) => {
      const source = read(file);
      expect(source).not.toContain('issues/new?template=submit-resource');
      expect(source).toContain('const submitUrl = `${base}/submit/`;');
    },
  );
});
