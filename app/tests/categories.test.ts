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
});
