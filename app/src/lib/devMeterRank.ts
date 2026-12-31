// What a member profile shows of a DEVmeter rank, shared by the build (members/[owner]) and
// the browser (profile, which only learns whose profile it shows at runtime), so both render
// the same badge and card from the same computeDevRanks result.

export interface DevMeterRank {
  devRank: number;
  total: number;
}

export function devMeterBadge({ devRank, total }: DevMeterRank) {
  return {
    label: `DEVmeter #${devRank}`,
    title: `DEVmeter #${devRank} of ${total}`,
    highlighted: devRank <= 10,
  };
}

export function devRankHistoryUrl(base: string, owner: string): string {
  return `${base.replace(/\/+$/, '')}/api/devrank-history?owner=${encodeURIComponent(owner.toLowerCase())}`;
}

/**
 * The rank of `login` in `ranking` (owner slugs in DEVmeter rank order, as computeDevRanks
 * returns them), or null when it has none.
 */
export function devMeterRankOf(ranking: readonly string[], login: string | null | undefined): DevMeterRank | null {
  const slug = (login ?? '').trim().toLowerCase();
  if (!slug) return null;
  const index = ranking.indexOf(slug);
  return index === -1 ? null : { devRank: index + 1, total: ranking.length };
}
