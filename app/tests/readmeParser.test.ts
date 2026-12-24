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

  it('parses 2-level category (##) and subcategory (###) headings and skips Footnotes', () => {
    const md = `
# Awesome Unreal

## Contents
- [Plugins](#plugins)
  - [AI & Machine Learning](#ai--machine-learning)

## Plugins

### AI & Machine Learning
- [BTUtilityPlugin](https://github.com/kamrann/BTUtilityPlugin) - Utility AI.

### Editor
- [EditorTool](https://github.com/Foo/EditorTool) - Editor extension.

## Footnotes
- [Archived](https://example.com/archived) - Should be skipped.
`;

    const entries = parseAwesomeReadme(md);
    expect(entries).toHaveLength(2);

    expect(entries[0]).toMatchObject({
      name: 'BTUtilityPlugin',
      category: 'AI & Machine Learning',
      categorySlug: 'ai-and-machine-learning',
      categoryGroup: 'Plugins',
      categoryGroupSlug: 'plugins',
    });

    expect(entries[1]).toMatchObject({
      name: 'EditorTool',
      category: 'Editor',
      categorySlug: 'editor',
      categoryGroup: 'Plugins',
      categoryGroupSlug: 'plugins',
    });
  });
});
