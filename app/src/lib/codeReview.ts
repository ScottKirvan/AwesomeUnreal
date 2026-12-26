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
