import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deriveModuleScope,
  inferUeVersions,
  normalizeUeVersions,
  parseUpluginJson,
} from '../src/lib/uplugin.js';

describe('parseUpluginJson', () => {
  it('parses subfolder .uplugin with trailing commas and detects prebuilt binaries', () => {
    const raw = `{
      "FriendlyName": "My Cool Plugin",
      "VersionName": "v1.2.0",
      "Category": "Editor",
      "CreatedBy": "Scott Kirvan",
      "CreatedByURL": "https://www.skvfx.com",
      "DocsURL": "https://www.scottkirvan.com/ScooterUtils/",
      "FabURL": "com.epicgames.launcher://ue/Fab/product/TODO TODO",
      "IsBetaVersion": true,
      "EngineVersion": "5.4.0",
      "Modules": [
        { "Name": "MyPluginRuntime", "Type": "Runtime", "PlatformAllowList": ["Win64", "Mac"] },
        { "Name": "MyPluginEditor", "Type": "Editor" },
      ],
      "Plugins": [
        { "Name": "EnhancedInput", "Enabled": true },
        { "Name": "DisabledPlugin", "Enabled": false }
      ],
      "SupportedTargetPlatforms": ["Win64", "Linux"]
    }`;

    const meta = parseUpluginJson(raw, 'Plugins/MyPlugin/MyPlugin.uplugin', [
      'Plugins/MyPlugin/MyPlugin.uplugin',
      'Plugins/MyPlugin/Binaries/Win64/MyPlugin.dll',
    ]);

    expect(meta).toEqual({
      friendlyName: 'My Cool Plugin',
      versionName: 'v1.2.0',
      category: 'Editor',
      createdBy: 'Scott Kirvan',
      createdByUrl: 'https://www.skvfx.com',
      docsUrl: 'https://www.scottkirvan.com/ScooterUtils/',
      isBetaVersion: true,
      engineVersion: '5.4.0',
      modules: [
        { name: 'MyPluginRuntime', type: 'Runtime' },
        { name: 'MyPluginEditor', type: 'Editor' },
      ],
      plugins: ['EnhancedInput'],
      supportedTargetPlatforms: ['Win64', 'Linux', 'Mac'],
      hasPrebuiltBinaries: true,
      upluginPath: 'Plugins/MyPlugin/MyPlugin.uplugin',
    });
  });

  it('returns null for invalid JSON', () => {
    expect(parseUpluginJson('{not valid', 'Foo.uplugin')).toBeNull();
  });
});

describe('deriveModuleScope', () => {
  it('classifies runtime, editor, both, and unknown across UE EHostType variants', () => {
    expect(deriveModuleScope([{ name: 'A', type: 'Runtime' }])).toBe('runtime');
    expect(deriveModuleScope([{ name: 'A', type: 'RuntimeAndProgram' }])).toBe('runtime');
    expect(deriveModuleScope([{ name: 'A', type: 'CookedOnly' }])).toBe('runtime');
    expect(deriveModuleScope([{ name: 'A', type: 'Editor' }])).toBe('editor');
    expect(deriveModuleScope([{ name: 'A', type: 'EditorAndProgram' }])).toBe('editor');
    expect(deriveModuleScope([{ name: 'A', type: 'UncookedOnly' }])).toBe('editor');
    expect(
      deriveModuleScope([
        { name: 'ScooterUtils', type: 'Editor' },
        { name: 'ScooterUtilsBPLibraryModule', type: 'RuntimeAndProgram' },
      ]),
    ).toBe('both');
    expect(deriveModuleScope([])).toBe('unknown');
  });
});

describe('inferUeVersions', () => {
  it('extracts version from EngineVersion and description, falling back to pre-2022 lastPushedAt', () => {
    expect(inferUeVersions({ engineVersion: '5.4.0' })).toEqual(['5.4']);
    expect(inferUeVersions({ engineVersion: '5.00.0' })).toEqual(['5.0']);
    expect(inferUeVersions({ lastPushedAt: '2020-05-01T00:00:00Z' })).toEqual(['UE4']);
    expect(
      inferUeVersions({ lastPushedAt: '2025-01-10T00:00:00Z', description: 'Works with UE 5.5' }),
    ).toEqual(['5.5']);
    expect(
      inferUeVersions({
        releaseAssets: ['ProceduralDungeon_v3.9.5+UE4.27.zip', 'ProceduralDungeon_v3.9.5+UE5.9.zip'],
      }),
    ).toEqual(['4.27', '5.9']);
  });

  it('does not infer UE5 solely from >=2022 lastPushedAt when no version signal exists', () => {
    expect(inferUeVersions({ lastPushedAt: '2023-11-03T00:00:00Z', description: 'A plugin' })).toEqual(
      [],
    );
  });

  it('identifies UE4-only plugins from README and UE4-only required plugins even if pushed after 2022', () => {
    expect(
      inferUeVersions({
        lastPushedAt: '2023-11-03T00:00:00Z',
        description: "Rama's Victory BP Plugin",
        readme: 'UE4 Forum Link ~ Victory BP Library Thread',
        requiredPlugins: ['ApexDestruction'],
      }),
    ).toEqual(['UE4']);
  });

  it('picks up Unreal Engine version from GitHub topics', () => {
    expect(inferUeVersions({ topics: ['unreal-engine-5', 'ue5'] })).toEqual(['UE5']);
  });

  it('normalizes legacy 5.00 and 5.0.0 version tags to 5.0 and deduplicates', () => {
    expect(normalizeUeVersions(['5.00', '5.0', '5.0.0', '4.27', 'ue5'])).toEqual([
      '5.0',
      '4.27',
      'UE5',
    ]);
  });
});

describe('code review .uplugin Summary panel', () => {
  it('omits the .uplugin Summary section when resource.upluginMeta is absent', () => {
    const codeReviewPage = readFileSync(
      path.resolve(process.cwd(), 'src/pages/code-review/[id].astro'),
      'utf8',
    );
    expect(codeReviewPage).toMatch(
      /resource\.upluginMeta\s*&&\s*\(\s*<section class="panel">\s*<h2>\.uplugin Summary<\/h2>/s,
    );
    expect(codeReviewPage).not.toContain('No <code>.uplugin</code> manifest detected');

    const detailPage = readFileSync(
      path.resolve(process.cwd(), 'src/pages/resources/[id].astro'),
      'utf8',
    );
    expect(detailPage).not.toContain('.uplugin Inspector');
  });
});
