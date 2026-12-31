import { computeDevRanks } from './devRank.js';
import type { CatalogResource, MemberProfile } from './types.js';

export interface OtherMember {
  slug: string;
  owner: string;
  displayName: string;
  pluginCount: number;
  stars: number;
  topTopic: string;
}

export interface MemberPageProps {
  owner: string;
  displayName: string;
  memberProfile: MemberProfile | null;
  avatarUrl: string | null;
  resources: CatalogResource[];
  contributedResources: Array<{ resource: CatalogResource; contributions: number }>;
  otherMembers: OtherMember[];
  devRank: number;
  totalMaintainers: number;
}

/**
 * One entry per `members/[owner]` page: every GitHub owner and non-bot contributor, with the
 * DEVmeter rank of `computeDevRanks` as of `rankedAtMs`.
 */
export function memberPageEntries(
  resources: CatalogResource[],
  rankedAtMs: number,
): Array<{ params: { owner: string }; props: MemberPageProps }> {
  const byOwner = new Map<
    string,
    {
      owner: string;
      displayName: string;
      memberProfile: MemberProfile | null;
      avatarUrl: string | null;
      resources: CatalogResource[];
      contributedResources: Array<{ resource: CatalogResource; contributions: number }>;
    }
  >();

  for (const r of resources) {
    if (!r.githubOwner) continue;
    const key = r.githubOwner.toLowerCase();
    const existing = byOwner.get(key);
    const createdBy = r.upluginMeta?.createdBy;
    if (existing) {
      existing.resources.push(r);
      if (!existing.memberProfile && r.memberProfile) existing.memberProfile = r.memberProfile;
      if (!existing.avatarUrl && r.memberProfile?.avatarUrl) existing.avatarUrl = r.memberProfile.avatarUrl;
      if (r.memberProfile?.name) existing.displayName = r.memberProfile.name;
      else if (!existing.displayName && createdBy) existing.displayName = createdBy;
    } else {
      byOwner.set(key, {
        owner: r.githubOwner,
        displayName: r.memberProfile?.name || createdBy || r.githubOwner,
        memberProfile: r.memberProfile ?? null,
        avatarUrl: r.memberProfile?.avatarUrl ?? null,
        resources: [r],
        contributedResources: [],
      });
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
        if (!existing.contributedResources.some((x) => x.resource.id === r.id)) {
          existing.contributedResources.push({ resource: r, contributions: c.contributions });
        }
        if (!existing.avatarUrl && c.avatarUrl) existing.avatarUrl = c.avatarUrl;
      } else {
        byOwner.set(cKey, {
          owner: c.login,
          displayName: c.login,
          memberProfile: null,
          avatarUrl: c.avatarUrl ?? null,
          resources: [],
          contributedResources: [{ resource: r, contributions: c.contributions }],
        });
      }
    }
  }

  const allOwners = Array.from(byOwner.entries()).map(([slug, data]) => {
    const allRes = [...data.resources, ...data.contributedResources.map((c) => c.resource)];
    return {
      slug,
      owner: data.owner,
      displayName: data.displayName,
      pluginCount: data.resources.length,
      stars: data.resources.reduce((s, r) => s + (r.githubStars ?? 0), 0),
      topTopic: allRes.flatMap((r) => r.topics ?? [])[0] ?? 'Unreal Engine',
    };
  });

  const ranks = computeDevRanks(resources, rankedAtMs);
  const rankMap = new Map(ranks.map((entry) => [entry.ownerSlug, entry.devRank]));

  return Array.from(byOwner.entries()).map(([ownerSlug, data]) => {
    const otherMembers = allOwners
      .filter((o) => o.slug !== ownerSlug)
      .sort((a, b) => b.stars - a.stars)
      .slice(0, 3);
    return {
      params: { owner: ownerSlug },
      props: {
        owner: data.owner,
        displayName: data.displayName,
        memberProfile: data.memberProfile,
        avatarUrl: data.avatarUrl,
        resources: data.resources.sort((a, b) => b.githubStars - a.githubStars),
        contributedResources: data.contributedResources.sort(
          (a, b) => b.contributions - a.contributions,
        ),
        otherMembers,
        devRank: rankMap.get(ownerSlug) ?? 0,
        totalMaintainers: ranks.length,
      },
    };
  });
}
