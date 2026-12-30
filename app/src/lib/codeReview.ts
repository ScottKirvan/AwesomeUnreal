import type { CodeReviewReport } from './types.js';

export function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Formats review timestamp, optional branch, and optional short commit SHA. */
export function formatCodeReviewMeta(
  codeReview: Pick<CodeReviewReport, 'evaluatedAt' | 'branch'>,
  commitSha?: string | null,
): string {
  const parts: string[] = [];
  const d = new Date(codeReview.evaluatedAt);
  if (Number.isFinite(d.getTime())) {
    const iso = d.toISOString();
    parts.push(`${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`);
  }
  const branch = codeReview.branch?.trim();
  const shortSha = commitSha?.trim().slice(0, 10);
  const refPart = [branch, shortSha ? `(${shortSha})` : ''].filter(Boolean).join(' ');
  if (refPart) parts.push(refPart);
  return parts.join(', ');
}

/** Smooth red -> amber -> green color for a 0..100 score. */
export function scoreColor(score: number): string {
  const s = clampScore(score);
  const hue = Math.round((s / 100) * 120);
  return `hsl(${hue}, 74%, 45%)`;
}

/** Resolves the clamped 0..100 overall score from a code review report. */
export function overallCodeReviewScore(
  codeReview: Pick<CodeReviewReport, 'overallScore' | 'buckets'>,
): number {
  if (typeof codeReview.overallScore === 'number' && Number.isFinite(codeReview.overallScore)) {
    return clampScore(codeReview.overallScore);
  }
  if (codeReview.buckets.length === 0) return 0;
  const avg = codeReview.buckets.reduce((sum, b) => sum + b.score, 0) / codeReview.buckets.length;
  return clampScore(avg);
}

/** Maps a 0..100 score to a letter grade (A..F). */
export function codeReviewGrade(score: number): 'A' | 'B' | 'C' | 'D' | 'F' {
  const s = clampScore(score);
  if (s >= 90) return 'A';
  if (s >= 80) return 'B';
  if (s >= 70) return 'C';
  if (s >= 60) return 'D';
  return 'F';
}

/** Derives a 2-letter periodic-table style atomic symbol from a plugin name. */
export function pluginInitials(name: string): string {
  const tokens = name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  if (tokens.length >= 2) {
    return `${tokens[0][0].toUpperCase()}${tokens[1][0].toLowerCase()}`;
  }
  if (tokens.length === 1) {
    const word = tokens[0];
    return word.length >= 2
      ? `${word[0].toUpperCase()}${word[1].toLowerCase()}`
      : word[0].toUpperCase();
  }
  return 'Ue';
}
