import type { ModuleScope, UpluginMeta, UpluginModule } from './types.js';

interface RawUplugin {
  FriendlyName?: unknown;
  EngineVersion?: unknown;
  Modules?: Array<{ Name?: unknown; Type?: unknown }>;
  Plugins?: Array<{ Name?: unknown; Enabled?: unknown }>;
  SupportedTargetPlatforms?: unknown[];
}

const PREBUILT_BINARY_RE = /(?:^|\/)Binaries\/.*\.(?:dll|so|dylib|lib|a)$/i;

export function parseUpluginJson(
  rawJson: string,
  upluginPath: string,
  treePaths: string[] = [],
): UpluginMeta | null {
  try {
    // Strip UTF-8 BOM and trailing commas common in hand-edited .uplugin files
    const cleaned = rawJson.replace(/^\uFEFF/, '').replace(/,\s*([}\]])/g, '$1');
    const data = JSON.parse(cleaned) as RawUplugin;

    const modules: UpluginModule[] = Array.isArray(data.Modules)
      ? data.Modules.filter((m) => typeof m?.Name === 'string' && typeof m?.Type === 'string').map(
          (m) => ({
            name: String(m.Name),
            type: String(m.Type),
          }),
        )
      : [];

    const plugins: string[] = Array.isArray(data.Plugins)
      ? data.Plugins.filter((p) => typeof p?.Name === 'string' && p?.Enabled !== false).map((p) =>
          String(p.Name),
        )
      : [];

    const supportedTargetPlatforms: string[] = Array.isArray(data.SupportedTargetPlatforms)
      ? data.SupportedTargetPlatforms.filter((p): p is string => typeof p === 'string')
      : [];

    const hasPrebuiltBinaries = treePaths.some((p) => PREBUILT_BINARY_RE.test(p));

    return {
      ...(typeof data.FriendlyName === 'string' ? { friendlyName: data.FriendlyName } : {}),
      ...(typeof data.EngineVersion === 'string' ? { engineVersion: data.EngineVersion } : {}),
      modules,
      plugins,
      supportedTargetPlatforms,
      hasPrebuiltBinaries,
      upluginPath,
    };
  } catch {
    return null;
  }
}

const RUNTIME_HOST_TYPES = new Set([
  'runtime',
  'runtimenocommandlet',
  'runtimeandprogram',
  'clientonly',
  'serveronly',
  'cookedonly',
]);

const EDITOR_HOST_TYPES = new Set([
  'editor',
  'editornocommandlet',
  'editorandprogram',
  'uncookedonly',
  'developer',
  'developertool',
]);

export function deriveModuleScope(modules: UpluginModule[]): ModuleScope {
  if (modules.length === 0) return 'unknown';
  let hasRuntime = false;
  let hasEditor = false;

  for (const mod of modules) {
    const t = mod.type.toLowerCase();
    if (RUNTIME_HOST_TYPES.has(t)) {
      hasRuntime = true;
    } else if (EDITOR_HOST_TYPES.has(t)) {
      hasEditor = true;
    }
  }

  if (hasRuntime && hasEditor) return 'both';
  if (hasRuntime) return 'runtime';
  if (hasEditor) return 'editor';
  return 'unknown';
}

const UE4_ONLY_PLUGINS = new Set(['ApexDestruction', 'PhysXVehicles']);

export interface UeVersionSignals {
  engineVersion?: string;
  lastPushedAt?: string | null;
  description?: string;
  readme?: string | null;
  topics?: string[];
  requiredPlugins?: string[];
}

export function inferUeVersions(signals: UeVersionSignals): string[] {
  const versions = new Set<string>();
  const {
    engineVersion,
    lastPushedAt = null,
    description = '',
    readme = null,
    topics = [],
    requiredPlugins = [],
  } = signals;

  if (engineVersion) {
    const match = engineVersion.match(/^(\d+)\.(\d+)/);
    if (match) {
      versions.add(`UE${match[1]}`);
      versions.add(`${match[1]}.${match[2]}`);
    }
  }

  if (requiredPlugins.some((p) => UE4_ONLY_PLUGINS.has(p)) && !versions.has('UE5')) {
    versions.add('UE4');
  }

  const combinedText = [description, topics.join(' '), readme ?? ''].join('\n');
  const textMatches = combinedText.matchAll(/\b(?:UE|Unreal\s+Engine)\s*([45](?:\.\d+)?)\b/gi);
  for (const m of textMatches) {
    const ver = m[1];
    if (ver.includes('.')) {
      versions.add(`UE${ver[0]}`);
      versions.add(ver);
    } else {
      versions.add(`UE${ver}`);
    }
  }

  // Only infer UE4 from pre-2022 activity; never assert UE5 from date alone
  if (versions.size === 0 && lastPushedAt) {
    const pushedYear = new Date(lastPushedAt).getUTCFullYear();
    if (!Number.isNaN(pushedYear) && pushedYear < 2022) {
      versions.add('UE4');
    }
  }

  return Array.from(versions);
}
