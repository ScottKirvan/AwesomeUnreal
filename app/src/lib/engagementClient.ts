import { normalizeBase } from './authLoginUi.js';
import { normalizeSubjectUrl } from './subjectUrl.js';

export interface VoteCounts {
  upvotes: number;
  downvotes: number;
}

export type VoteValue = 1 | -1 | 0;

export interface FetchVotesResult {
  ok: boolean;
  counts: Record<string, VoteCounts>;
  myVotes: Record<string, 1 | -1>;
}

export type SubmitVoteResult =
  | {
      ok: true;
      subjectKey: string;
      upvotes: number;
      downvotes: number;
      myVote: VoteValue;
    }
  | {
      ok: false;
      status: number;
      message: string;
    };

export interface ImpressionsResult {
  ok: boolean;
  impressions: Record<string, number>;
}

const MAX_BATCH_KEYS = 50;

export function normalizeEngagementKeys(keys: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keys) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = normalizeSubjectUrl(trimmed);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

export function formatImpressionsCount(count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(safe);
}

export async function fetchVotes(base: string, subjectKeys: string[]): Promise<FetchVotesResult> {
  const keys = normalizeEngagementKeys(subjectKeys);
  if (keys.length === 0) return { ok: true, counts: {}, myVotes: {} };

  const prefix = normalizeBase(base);
  const counts: Record<string, VoteCounts> = {};
  const myVotes: Record<string, 1 | -1> = {};
  let anyOk = false;

  for (let i = 0; i < keys.length; i += MAX_BATCH_KEYS) {
    const chunk = keys.slice(i, i + MAX_BATCH_KEYS);
    try {
      const res = await fetch(
        `${prefix}/api/votes?subjectKeys=${encodeURIComponent(chunk.join(','))}`,
        {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        },
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        counts?: Record<string, VoteCounts>;
        myVotes?: Record<string, 1 | -1>;
      } | null;
      if (data?.counts) Object.assign(counts, data.counts);
      if (data?.myVotes) Object.assign(myVotes, data.myVotes);
      anyOk = true;
    } catch {
      // Offline or static preview fallback
    }
  }

  return { ok: anyOk, counts, myVotes };
}

export async function submitVote(
  base: string,
  subjectKey: string,
  vote: VoteValue,
): Promise<SubmitVoteResult> {
  const prefix = normalizeBase(base);
  const normalizedKey = normalizeSubjectUrl(subjectKey.trim());
  try {
    const res = await fetch(`${prefix}/api/votes`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ subjectKey: normalizedKey, vote }),
    });
    const payload = (await res.json().catch(() => null)) as {
      subjectKey?: string;
      upvotes?: number;
      downvotes?: number;
      myVote?: VoteValue;
      message?: string;
      error?: string;
    } | null;
    if (!res.ok || !payload) {
      return {
        ok: false,
        status: res.status,
        message: payload?.message || payload?.error || 'Could not save vote',
      };
    }
    return {
      ok: true,
      subjectKey: payload.subjectKey || normalizedKey,
      upvotes: Number(payload.upvotes ?? 0),
      downvotes: Number(payload.downvotes ?? 0),
      myVote: payload.myVote ?? vote,
    };
  } catch {
    return { ok: false, status: 0, message: 'Network error' };
  }
}

export async function fetchImpressions(
  base: string,
  subjectKeys: string[],
): Promise<ImpressionsResult> {
  const keys = normalizeEngagementKeys(subjectKeys);
  if (keys.length === 0) return { ok: true, impressions: {} };

  const prefix = normalizeBase(base);
  const impressions: Record<string, number> = {};
  let anyOk = false;

  for (let i = 0; i < keys.length; i += MAX_BATCH_KEYS) {
    const chunk = keys.slice(i, i + MAX_BATCH_KEYS);
    try {
      const res = await fetch(
        `${prefix}/api/impressions?subjectKeys=${encodeURIComponent(chunk.join(','))}`,
        {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        },
      );
      if (!res.ok) continue;
      const data = (await res.json()) as { impressions?: Record<string, number> } | null;
      if (data?.impressions) Object.assign(impressions, data.impressions);
      anyOk = true;
    } catch {
      // Offline or static preview fallback
    }
  }

  return { ok: anyOk, impressions };
}

export async function recordImpressions(
  base: string,
  subjectKeys: string[],
): Promise<ImpressionsResult> {
  const keys = normalizeEngagementKeys(subjectKeys);
  if (keys.length === 0) return { ok: true, impressions: {} };

  const prefix = normalizeBase(base);
  const impressions: Record<string, number> = {};
  let anyOk = false;

  for (let i = 0; i < keys.length; i += MAX_BATCH_KEYS) {
    const chunk = keys.slice(i, i + MAX_BATCH_KEYS);
    try {
      const res = await fetch(`${prefix}/api/impressions`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ subjectKeys: chunk }),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { impressions?: Record<string, number> } | null;
      if (data?.impressions) Object.assign(impressions, data.impressions);
      anyOk = true;
    } catch {
      // Offline or static preview fallback
    }
  }

  return { ok: anyOk, impressions };
}
