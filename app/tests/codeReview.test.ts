import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  codeReviewGrade,
  formatCodeReviewMeta,
  overallCodeReviewScore,
  pluginInitials,
  scoreColor,
} from '../src/lib/codeReview.js';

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

  it('computes overall score, letter grade, and periodic-table initials', () => {
    expect(overallCodeReviewScore({ overallScore: 92, buckets: [] })).toBe(92);
    expect(
      overallCodeReviewScore({
        buckets: [
          { id: 'safety', label: 'Safety', score: 80, findings: [] },
          { id: 'quality', label: 'Code Quality', score: 90, findings: [] },
        ],
      }),
    ).toBe(85);
    expect(overallCodeReviewScore({ buckets: [] })).toBe(0);

    expect(codeReviewGrade(95)).toBe('A');
    expect(codeReviewGrade(90)).toBe('A');
    expect(codeReviewGrade(82)).toBe('B');
    expect(codeReviewGrade(74)).toBe('C');
    expect(codeReviewGrade(60)).toBe('D');
    expect(codeReviewGrade(59)).toBe('F');

    expect(pluginInitials('ALS-Refactored')).toBe('Ar');
    expect(pluginInitials('ScooterUtils')).toBe('Su');
    expect(pluginInitials('Gameplay Abilities')).toBe('Ga');
    expect(pluginInitials('Valkyrie')).toBe('Va');
    expect(pluginInitials('')).toBe('Ue');
  });
});

describe('code-review.yml workflow', () => {
  it('delegates scanning to AwesomeUnreal-CodeReview and persists reports', () => {
    const wfPath = path.resolve(process.cwd(), '../.github/workflows/code-review.yml');
    const yamlText = readFileSync(wfPath, 'utf8');
    expect(yamlText).toContain('workflow_dispatch:');
    expect(yamlText).not.toContain('repository_dispatch:');
    expect(yamlText).toContain('ScottKirvan/AwesomeUnreal-CodeReview/.github/workflows/vet.yml@v1.1.1');
    expect(yamlText).toContain('code-review-report');
    expect(yamlText).toContain('gitleaks-secrets');
  });
});

describe('public code-review/[id].astro page', () => {
  it('renders periodic-table chit, bucket breakdown, findings with secret redaction, and .uplugin summary', () => {
    const pagePath = path.resolve(process.cwd(), 'src/pages/code-review/[id].astro');
    const source = readFileSync(pagePath, 'utf8');
    expect(source).toContain('class="cr-periodic-chit"');
    expect(source).toContain('codeReviewGrade');
    expect(source).toContain('pluginInitials');
    expect(source).toContain('gitleaks-secrets');
    expect(source).toContain('.uplugin Summary');
  });
});
