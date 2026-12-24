import { describe, expect, it } from 'vitest';
import { groupCategories } from '../src/lib/categories.js';

describe('groupCategories', () => {
  it('groups known categories into top-level buckets and puts unknown slugs in Other', () => {
    const groups = groupCategories([
      { name: 'AI', slug: 'ai', count: 10 },
      { name: 'Editor', slug: 'editor', count: 5 },
      { name: 'Documents', slug: 'documents', count: 3 },
      { name: 'CustomStuff', slug: 'custom-stuff', count: 2 },
    ]);

    expect(groups.map((g) => ({ id: g.id, totalCount: g.totalCount }))).toEqual([
      { id: 'gameplay-ai', totalCount: 10 },
      { id: 'editor-tools-ci', totalCount: 5 },
      { id: 'templates-docs', totalCount: 3 },
      { id: 'other', totalCount: 2 },
    ]);
  });

  it('uses explicit group/groupSlug metadata from 2-level READMEs when present', () => {
    const groups = groupCategories([
      {
        name: 'Utilities',
        slug: 'utilities',
        count: 29,
        group: 'Plugins',
        groupSlug: 'plugins',
      },
      {
        name: 'AI & Machine Learning',
        slug: 'ai-machine-learning',
        count: 9,
        group: 'Plugins',
        groupSlug: 'plugins',
      },
      {
        name: 'Build, CI & Containers',
        slug: 'build-ci-containers',
        count: 3,
        group: 'Tools & Integrations',
        groupSlug: 'tools-integrations',
      },
    ]);

    expect(groups).toEqual([
      {
        id: 'plugins',
        label: 'Plugins',
        totalCount: 38,
        categories: [
          {
            name: 'AI & Machine Learning',
            slug: 'ai-machine-learning',
            count: 9,
            group: 'Plugins',
            groupSlug: 'plugins',
          },
          {
            name: 'Utilities',
            slug: 'utilities',
            count: 29,
            group: 'Plugins',
            groupSlug: 'plugins',
          },
        ],
      },
      {
        id: 'tools-integrations',
        label: 'Tools & Integrations',
        totalCount: 3,
        categories: [
          {
            name: 'Build, CI & Containers',
            slug: 'build-ci-containers',
            count: 3,
            group: 'Tools & Integrations',
            groupSlug: 'tools-integrations',
          },
        ],
      },
    ]);
  });
});
