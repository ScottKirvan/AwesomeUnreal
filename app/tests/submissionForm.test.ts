import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSubmissionConfig, submissionOutcome, submissionPayload } from '../src/lib/submissionForm.js';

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
