import { describe, expect, it } from 'vitest';
import { deriveModuleScope, inferUeVersions, parseUpluginJson } from '../src/lib/uplugin.js';

describe('parseUpluginJson', () => {
  it('parses subfolder .uplugin with trailing commas and detects prebuilt binaries', () => {
    const raw = `{
      "FriendlyName": "My Cool Plugin",
      "EngineVersion": "5.4.0",
      "Modules": [
        { "Name": "MyPluginRuntime", "Type": "Runtime" },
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
      engineVersion: '5.4.0',
      modules: [
        { name: 'MyPluginRuntime', type: 'Runtime' },
        { name: 'MyPluginEditor', type: 'Editor' },
      ],
      plugins: ['EnhancedInput'],
      supportedTargetPlatforms: ['Win64', 'Linux'],
      hasPrebuiltBinaries: true,
      upluginPath: 'Plugins/MyPlugin/MyPlugin.uplugin',
    });
  });

  it('returns null for invalid JSON', () => {
    expect(parseUpluginJson('{not valid', 'Foo.uplugin')).toBeNull();
  });
});

describe('deriveModuleScope', () => {
  it('classifies runtime, editor, both, and unknown', () => {
    expect(deriveModuleScope([{ name: 'A', type: 'Runtime' }])).toBe('runtime');
    expect(deriveModuleScope([{ name: 'A', type: 'Editor' }])).toBe('editor');
    expect(
      deriveModuleScope([
        { name: 'A', type: 'Runtime' },
        { name: 'B', type: 'Editor' },
      ]),
    ).toBe('both');
    expect(deriveModuleScope([])).toBe('unknown');
  });
});

describe('inferUeVersions', () => {
  it('extracts version from EngineVersion and description, falling back to lastPushedAt', () => {
    expect(inferUeVersions('5.4.0', null, '')).toEqual(['UE5', '5.4']);
    expect(inferUeVersions(undefined, '2020-05-01T00:00:00Z', '')).toEqual(['UE4']);
    expect(inferUeVersions(undefined, '2025-01-10T00:00:00Z', 'Works with UE 5.5')).toEqual([
      'UE5',
      '5.5',
    ]);
  });
});
