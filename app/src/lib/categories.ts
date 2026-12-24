export interface CategoryInfo {
  name: string;
  slug: string;
  count: number;
  group?: string;
  groupSlug?: string;
}

export interface CategoryGroup {
  id: string;
  label: string;
  totalCount: number;
  categories: CategoryInfo[];
}

const GROUP_DEFS: Array<{ id: string; label: string; slugs: string[] }> = [
  {
    id: 'gameplay-ai',
    label: 'Gameplay & AI',
    slugs: [
      'ability-system',
      'ai',
      'character-movement',
      'controller',
      'gameplay',
      'pawn',
      'physics',
      'physic',
      'camera',
      'tweens-object-movements',
      'vr',
    ],
  },
  {
    id: 'graphics-audio-ui',
    label: 'Graphics, Audio & UI',
    slugs: [
      'effects',
      'graphics',
      'graphics-compute-plugins',
      'sound',
      'voice',
      'ui',
      'localization',
    ],
  },
  {
    id: 'systems-networking',
    label: 'Systems & Networking',
    slugs: [
      'anti-cheat-cheat',
      'data-exporter',
      'database-connector',
      'framework',
      'game-data',
      'game-environment',
      'game-save',
      'importer-runtime-data-loader',
      'machine-learning',
      'mobile',
      'modding',
      'networking',
      'node',
      'online-services',
      'plugin',
      'serializing',
      'utilities',
    ],
  },
  {
    id: 'editor-tools-ci',
    label: 'Editor, Tools & CI',
    slugs: [
      'build-tools-and-ci',
      'editor',
      'scripting',
      'text-editor-extensions',
      'text-formatter-parser',
      'tools',
    ],
  },
  {
    id: 'templates-docs',
    label: 'Templates & Docs',
    slugs: ['project-templates', 'template', 'documents'],
  },
];

export function groupCategories(categories: CategoryInfo[]): CategoryGroup[] {
  if (categories.some((c) => c.group && c.groupSlug)) {
    const byGroup = new Map<string, { label: string; categories: CategoryInfo[] }>();
    const ungrouped: CategoryInfo[] = [];

    for (const c of categories) {
      if (c.group && c.groupSlug) {
        const entry = byGroup.get(c.groupSlug) ?? { label: c.group, categories: [] };
        entry.categories.push(c);
        byGroup.set(c.groupSlug, entry);
      } else {
        ungrouped.push(c);
      }
    }

    const groups: CategoryGroup[] = [];
    for (const [id, { label, categories: list }] of byGroup.entries()) {
      const sorted = list.slice().sort((a, b) => a.name.localeCompare(b.name));
      groups.push({
        id,
        label,
        totalCount: sorted.reduce((sum, c) => sum + c.count, 0),
        categories: sorted,
      });
    }

    if (ungrouped.length > 0) {
      const sorted = ungrouped.slice().sort((a, b) => a.name.localeCompare(b.name));
      groups.push({
        id: 'other',
        label: 'Other',
        totalCount: sorted.reduce((sum, c) => sum + c.count, 0),
        categories: sorted,
      });
    }

    return groups;
  }

  const bySlug = new Map(categories.map((c) => [c.slug, c]));
  const assigned = new Set<string>();
  const groups: CategoryGroup[] = [];

  for (const def of GROUP_DEFS) {
    const matched: CategoryInfo[] = [];
    for (const slug of def.slugs) {
      const info = bySlug.get(slug);
      if (info) {
        matched.push(info);
        assigned.add(slug);
      }
    }
    if (matched.length > 0) {
      matched.sort((a, b) => a.name.localeCompare(b.name));
      groups.push({
        id: def.id,
        label: def.label,
        totalCount: matched.reduce((sum, c) => sum + c.count, 0),
        categories: matched,
      });
    }
  }

  const remaining = categories.filter((c) => !assigned.has(c.slug));
  if (remaining.length > 0) {
    remaining.sort((a, b) => a.name.localeCompare(b.name));
    groups.push({
      id: 'other',
      label: 'Other',
      totalCount: remaining.reduce((sum, c) => sum + c.count, 0),
      categories: remaining,
    });
  }

  return groups;
}
