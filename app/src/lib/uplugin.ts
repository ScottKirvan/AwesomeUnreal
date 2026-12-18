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

export function deriveModuleScope(modules: UpluginModule[]): ModuleScope {
  if (modules.length === 0) return 'unknown';
  let hasRuntime = false;
  let hasEditor = false;

  for (const mod of modules) {
    const t = mod.type.toLowerCase();
    if (t === 'runtime' || t === 'runtimenocommandlet' || t === 'clientonly' || t === 'serveronly') {
      hasRuntime = true;
    } else if (t.includes('editor') || t === 'developer' || t === 'developertool') {
      hasEditor = true;
    }
  }

  if (hasRuntime && hasEditor) return 'both';
  if (hasRuntime) return 'runtime';
  if (hasEditor) return 'editor';
  return 'unknown';
}

export function inferUeVersions(
  engineVersion: string | undefined,
  lastPushedAt: string | null,
  description: string,
): string[] {
  const versions = new Set<string>();

  if (engineVersion) {
    const match = engineVersion.match(/^(\d+)\.(\d+)/);
    if (match) {
      const major = match[1];
      const minor = match[2];
      versions.add(`UE${major}`);
      versions.add(`${major}.${minor}`);
    }
  }

  const descMatches = description.matchAll(/\bUE\s*([45](?:\.\d+)?)\b/gi);
  for (const m of descMatches) {
    const ver = m[1];
    if (ver.includes('.')) {
      versions.add(`UE${ver[0]}`);
      versions.add(ver);
    } else {
      versions.add(`UE${ver}`);
    }
  }

  // Upper-bound clue: if no explicit version was found, use lastPushedAt
  if (versions.size === 0 && lastPushedAt) {
    const pushedYear = new Date(lastPushedAt).getUTCFullYear();
    if (!Number.isNaN(pushedYear)) {
      if (pushedYear >= 2022) {
        versions.add('UE5');
      } else {
        versions.add('UE4');
      }
    }
  }

  return Array.from(versions);
}
