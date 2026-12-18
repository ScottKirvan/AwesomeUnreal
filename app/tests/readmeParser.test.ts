import { describe, expect, it } from 'vitest';
import { parseAwesomeReadme } from '../src/lib/readmeParser.js';

describe('parseAwesomeReadme', () => {
  it('parses categories, handles separator variants, missing descriptions, and deduplicates URLs', () => {
    const md = `
# Awesome Unreal

## Contents
- [AI](#ai)

## AI
- [BehaviorTreePlus](https://github.com/Foo/BehaviorTreePlus/) - Extended behavior tree nodes.
* [GOAP Plugin](http://github.com/Bar/GOAP.git) -- Goal-oriented action planning.
- [NoDescPlugin](https://github.com/Baz/NoDesc)
- [Duplicate](https://github.com/Foo/BehaviorTreePlus) - Should be skipped.

## Documents
- [UE5 Docs](https://dev.epicgames.com/documentation/en-us/unreal-engine/) — Official docs.
`;

    const entries = parseAwesomeReadme(md);
    expect(entries).toHaveLength(4);

    expect(entries[0]).toMatchObject({
      name: 'BehaviorTreePlus',
      subjectUrl: 'https://github.com/Foo/BehaviorTreePlus',
      category: 'AI',
      categorySlug: 'ai',
      description: 'Extended behavior tree nodes.',
      sourceType: 'github',
      githubOwner: 'Foo',
      githubRepo: 'BehaviorTreePlus',
    });

    expect(entries[1]).toMatchObject({
      name: 'GOAP Plugin',
      subjectUrl: 'https://github.com/Bar/GOAP',
      description: 'Goal-oriented action planning.',
    });

    expect(entries[2]).toMatchObject({
      name: 'NoDescPlugin',
      description: '',
    });

    expect(entries[3]).toMatchObject({
      name: 'UE5 Docs',
      category: 'Documents',
      categorySlug: 'documents',
      sourceType: 'external',
    });
  });
});
