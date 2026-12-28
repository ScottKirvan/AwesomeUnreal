import type { CatalogResource, RepoContributor } from './types.js';

export interface ContributorChip {
  login: string;
  avatarUrl: string | null;
  /** null for a maintainer who has no commits of their own, such as an organisation. */
  contributions: number | null;
  isMaintainer: boolean;
}

export function contributorsMaintainerFirst(
  resource: Pick<CatalogResource, 'githubOwner' | 'contributors'>,
): { people: ContributorChip[]; bots: RepoContributor[]; showCard: boolean } {
  const all = resource.contributors ?? [];
  const bots = all.filter((c) => c.isBot);
  const owner = resource.githubOwner?.toLowerCase();
  const people: ContributorChip[] = all
    .filter((c) => !c.isBot)
    .map((c) => ({
      login: c.login,
      avatarUrl: c.avatarUrl ?? null,
      contributions: c.contributions,
      isMaintainer: c.login.toLowerCase() === owner,
    }));
  const showCard = people.some((p) => !p.isMaintainer);
  if (!resource.githubOwner) return { people, bots, showCard };

  const maintainerIndex = people.findIndex((p) => p.isMaintainer);
  const maintainer =
    maintainerIndex === -1
      ? { login: resource.githubOwner, avatarUrl: null, contributions: null, isMaintainer: true }
      : people.splice(maintainerIndex, 1)[0];
  return { people: [maintainer, ...people], bots, showCard };
}
