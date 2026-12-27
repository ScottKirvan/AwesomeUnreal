import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  characterCount,
  isSubmissionConfig,
  lengthProblem,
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
