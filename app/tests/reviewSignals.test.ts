import { describe, expect, it } from 'vitest';
import {
  applyCurationOverrides,
  getCurationFlags,
  loadCurationData,
} from '../src/lib/curation.js';
import { detectReviewSignals } from '../src/lib/reviewSignals.js';
import type { CatalogResource } from '../src/lib/types.js';

describe('detectReviewSignals', () => {
  it('flags SaaS companion bridges like Seele-art-unreal', () => {
    const signals = detectReviewSignals({
      name: 'Seele-art-unreal',
      description:
        'Unreal Engine 5 Editor plugin for importing validated Seele Web FBX and texture transfers into local projects.',
      readmeText:
        'FBX, GLB, glTF, and OBJ models arrive through a local browser-to-editor bridge.',
      homepage: 'https://www.seeles.ai/features/create/unreal-game',
      license: 'MIT',
    });

    const codes = signals.map((s) => s.code);
    expect(codes).toContain('companion-bridge');
    expect(codes).toContain('external-account');
  });

  it('flags closed-source backend + royalty EULA repos like RedwoodPlugins', () => {
    const signals = detectReviewSignals({
      name: 'RedwoodPlugins',
      description: 'Unreal Plugins to support the Redwood Multiplayer Backend',
      readmeText:
        'The Redwood EULA has revenue royalty obligations. To get started, register for a Redwood account.',
      homepage: 'https://redwoodmultiplayer.com',
      license: 'NOASSERTION',
    });

    const codes = signals.map((s) => s.code);
    expect(codes).toContain('royalty-eula');
    expect(codes).toContain('custom-license');
    expect(codes).toContain('external-account');
    expect(codes).toContain('companion-bridge');
  });

  it('flags non-built-in .uplugin dependencies while ignoring Epic built-in plugins', () => {
    const signals = detectReviewSignals({
      name: 'SomeAddon',
      description: 'Adds custom nodes.',
      license: 'MIT',
      upluginPlugins: ['Niagara', 'EnhancedInput', 'SomeCommercialPlugin'],
    });

    expect(signals).toHaveLength(1);
    expect(signals[0].code).toBe('third-party-plugin-dep');
    expect(signals[0].evidence).toContain('SomeCommercialPlugin');
  });

  it('flags GitHub forks with upstream parent attribution warning', () => {
    const signals = detectReviewSignals({
      name: 'awesome-unreal',
      description: 'A categorized collection of awesome opensource Unreal Engine 4 and 5 repos.',
      license: 'Unlicense',
      isFork: true,
      forkParent: 'insthync/awesome-unreal',
    });

    expect(signals).toHaveLength(1);
    expect(signals[0].code).toBe('fork-repo');
    expect(signals[0].evidence).toContain('insthync/awesome-unreal');
  });

  it('returns no signals for clean standalone plugins', () => {
    const signals = detectReviewSignals({
      name: 'CleanPlugin',
      description: 'Lightweight gameplay utilities for Unreal Engine.',
      readmeText: 'Install into Plugins/ and enable in your .uproject.',
      license: 'MIT',
      upluginPlugins: ['GameplayAbilities', 'EnhancedInput'],
    });

    expect(signals).toEqual([]);
  });
});

describe('curation overrides', () => {
  it('applies the curated overrides for Seele-art-unreal and RedwoodPlugins to their README listings', () => {
    const curation = loadCurationData();
    const readmeEntries = [
      { owner: 'SeeleAI', repo: 'Seele-art-unreal', category: 'Utilities' },
      { owner: 'RedwoodMMO', repo: 'RedwoodPlugins', category: 'Utilities' },
    ].map(({ owner, repo, category }) => ({
      id: `${owner}-${repo}`.toLowerCase(),
      subjectUrl: `https://github.com/${owner}/${repo}`,
      name: repo,
      category,
      categorySlug: category.toLowerCase(),
      description: `${repo} description.`,
      sourceType: 'github' as const,
      githubOwner: owner,
      githubRepo: repo,
    }));

    const mockResources = readmeEntries.map(
      (entry) =>
        ({
          ...entry,
          githubStars: 0,
          githubForks: 0,
          lastPushedAt: null,
          repoCreatedAt: null,
          isArchived: false,
          license: null,
          headSha: null,
          topics: [],
          fundingLinks: [],
          ueVersions: [],
          upluginMeta: null,
          moduleType: 'unknown',
          hasBuildCs: false,
          aiReviewSummary: { status: 'stub', summary: null },
          readmeHtmlPath: null,
          updatedAt: new Date().toISOString(),
        }) satisfies CatalogResource,
    );

    const overlaid = applyCurationOverrides(mockResources, curation);
    const seele = overlaid.find((r) => r.githubRepo === 'Seele-art-unreal');
    const redwood = overlaid.find((r) => r.githubRepo === 'RedwoodPlugins');
    expect(getCurationFlags(seele?.curation)).toEqual(['external-service']);
    expect(getCurationFlags(redwood?.curation)).toEqual(['proprietary-backend', 'royalty-eula']);

    // Verify enrichment field overrides take effect
    const withFieldEdits = applyCurationOverrides(mockResources, {
      overrides: {
        'seeleai/seele-art-unreal': {
          status: 'approved',
          flags: ['external-service'],
          note: 'Edited title',
          reviewedAt: '2026-12-22',
          fields: { name: 'Seele Art Bridge', ueVersions: ['5.5', '5.8'] },
        },
      },
    });
    const editedSeele = withFieldEdits.find((r) => r.githubRepo === 'Seele-art-unreal');
    expect(editedSeele?.name).toBe('Seele Art Bridge');
    expect(editedSeele?.ueVersions).toEqual(['5.5', '5.8']);
  });
});
