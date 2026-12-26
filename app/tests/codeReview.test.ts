import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatCodeReviewMeta, scoreColor } from '../src/lib/codeReview.js';

describe('scoreColor & formatCodeReviewMeta', () => {
  it('maps 0..100 scores to red..green HSL colors', () => {
    expect(scoreColor(0)).toBe('hsl(0, 74%, 45%)');
    expect(scoreColor(50)).toBe('hsl(60, 74%, 45%)');
    expect(scoreColor(100)).toBe('hsl(120, 74%, 45%)');
  });

  it('formats code review timestamp, branch, and short commit SHA', () => {
    expect(
      formatCodeReviewMeta(
        { evaluatedAt: '2026-12-13T19:14:22.000Z', branch: 'main' },
        'dab96710b991f641fe1b1717a466c00f8a48477b',
      ),
    ).toBe('2026-12-13 19:14 UTC, main (dab96710b9)');
    expect(
      formatCodeReviewMeta(
        { evaluatedAt: '2026-12-13T19:14:22.000Z' },
        'dab96710b991f641fe1b1717a466c00f8a48477b',
      ),
    ).toBe('2026-12-13 19:14 UTC, (dab96710b9)');
  });
});

describe('code-review.yml workflow', () => {
  it('delegates scanning to AwesomeUnreal-CodeReview and persists reports', () => {
    const wfPath = path.resolve(process.cwd(), '../.github/workflows/code-review.yml');
    const yamlText = readFileSync(wfPath, 'utf8');
    expect(yamlText).toContain('workflow_dispatch:');
    expect(yamlText).toContain('repository_dispatch:');
    expect(yamlText).toContain('autoqa-code-review');
    expect(yamlText).toContain('ScottKirvan/AwesomeUnreal-CodeReview/.github/workflows/vet.yml@v1.0.0');
    expect(yamlText).toContain('code-review-report');
    expect(yamlText).toContain('gitleaks-secrets');
  });
});
