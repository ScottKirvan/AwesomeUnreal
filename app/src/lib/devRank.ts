import { computeDevMeterScore } from './sort.js';
import type { CatalogResource } from './types.js';

export interface DevRankEntry {
  ownerSlug: string;
  devRank: number;
  score: number;
}

/**
 * Computes DEVmeter scores and 1-based ranks across all GitHub owners and non-bot contributors
 * in a catalog resource list, matching `members/[owner].astro`.
 */
export function computeDevRanks(
  resources: ReadonlyArray<
    Pick<
      CatalogResource,
      | 'id'
      | 'githubOwner'
      | 'githubStars'
      | 'defaultBranchCommittedAt'
      | 'lastPushedAt'
      | 'contributors'
    >
  >,
  nowMs = Date.now(),
): DevRankEntry[] {
  const byOwner = new Map<
    string,
    {
      maintained: typeof resources[number][];
      contributed: typeof resources[number][];
    }
  >();

  for (const r of resources) {
    if (!r.githubOwner) continue;
    const key = r.githubOwner.toLowerCase();
    const existing = byOwner.get(key);
    if (existing) {
      existing.maintained.push(r);
    } else {
      byOwner.set(key, { maintained: [r], contributed: [] });
    }
  }

  for (const r of resources) {
    const ownerKey = (r.githubOwner ?? '').toLowerCase();
    for (const c of r.contributors ?? []) {
      if (c.isBot) continue;
      const cKey = c.login.toLowerCase();
      if (cKey === ownerKey) continue;
      const existing = byOwner.get(cKey);
      if (existing) {
        if (!existing.contributed.some((x) => x.id === r.id)) {
          existing.contributed.push(r);
        }
      } else {
        byOwner.set(cKey, { maintained: [], contributed: [r] });
      }
    }
  }

  const scored = Array.from(byOwner.entries()).map(([ownerSlug, data]) => {
    const maintainedStars = data.maintained.reduce((sum, r) => sum + (r.githubStars ?? 0), 0);
    const contributedStars = data.contributed.reduce((sum, r) => sum + (r.githubStars ?? 0), 0);
    const allRes = [...data.maintained, ...data.contributed];
    const latestPushedAt = allRes.reduce((max, r) => {
      const ts = Date.parse(r.defaultBranchCommittedAt || r.lastPushedAt || '') || 0;
      return ts > max ? ts : max;
    }, 0);
    const score = computeDevMeterScore(
      {
        maintainedStars,
        contributedStars,
        maintainedCount: data.maintained.length,
        contributedCount: data.contributed.length,
        latestPushedAt,
      },
      nowMs,
    );
    return { ownerSlug, score };
  });

  scored.sort((a, b) => b.score - a.score || a.ownerSlug.localeCompare(b.ownerSlug));
  return scored.map((entry, idx) => ({
    ownerSlug: entry.ownerSlug,
    devRank: idx + 1,
    score: entry.score,
  }));
}
