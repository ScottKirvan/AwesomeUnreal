import type { ModuleScope, UpluginMeta, UpluginModule } from './types.js';

interface RawUplugin {
  FriendlyName?: unknown;
  VersionName?: unknown;
  Description?: unknown;
  Category?: unknown;
  CreatedBy?: unknown;
  CreatedByURL?: unknown;
  DocsURL?: unknown;
  SupportURL?: unknown;
  FabURL?: unknown;
  CanContainContent?: unknown;
  IsBetaVersion?: unknown;
  IsExperimentalVersion?: unknown;
  EngineVersion?: unknown;
  Modules?: Array<{ Name?: unknown; Type?: unknown; PlatformAllowList?: unknown[] }>;
  Plugins?: Array<{ Name?: unknown; Enabled?: unknown }>;
  SupportedTargetPlatforms?: unknown[];
}

function nonEmptyString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function validFabUrl(val: unknown): string | undefined {
  const s = nonEmptyString(val);
  if (!s || /\bTODO\b/i.test(s)) return undefined;
  return s;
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

    const platformSet = new Set<string>();
    if (Array.isArray(data.SupportedTargetPlatforms)) {
      for (const p of data.SupportedTargetPlatforms) {
        if (typeof p === 'string' && p.trim()) platformSet.add(p.trim());
      }
    }
    if (Array.isArray(data.Modules)) {
      for (const m of data.Modules) {
        if (Array.isArray(m?.PlatformAllowList)) {
          for (const p of m.PlatformAllowList) {
            if (typeof p === 'string' && p.trim()) platformSet.add(p.trim());
          }
        }
      }
    }
    const supportedTargetPlatforms = Array.from(platformSet);

    const hasPrebuiltBinaries = treePaths.some((p) => PREBUILT_BINARY_RE.test(p));

    const friendlyName = nonEmptyString(data.FriendlyName);
    const versionName = nonEmptyString(data.VersionName);
    const description = nonEmptyString(data.Description);
    const category = nonEmptyString(data.Category);
    const createdBy = nonEmptyString(data.CreatedBy);
    const createdByUrl = nonEmptyString(data.CreatedByURL);
    const docsUrl = nonEmptyString(data.DocsURL);
    const supportUrl = nonEmptyString(data.SupportURL);
    const fabUrl = validFabUrl(data.FabURL);
    const engineVersion = nonEmptyString(data.EngineVersion);

    return {
      ...(friendlyName ? { friendlyName } : {}),
      ...(versionName ? { versionName } : {}),
      ...(description ? { description } : {}),
      ...(category ? { category } : {}),
      ...(createdBy ? { createdBy } : {}),
      ...(createdByUrl ? { createdByUrl } : {}),
      ...(docsUrl ? { docsUrl } : {}),
      ...(supportUrl ? { supportUrl } : {}),
      ...(fabUrl ? { fabUrl } : {}),
      ...(typeof data.CanContainContent === 'boolean'
        ? { canContainContent: data.CanContainContent }
        : {}),
      ...(typeof data.IsBetaVersion === 'boolean' ? { isBetaVersion: data.IsBetaVersion } : {}),
      ...(typeof data.IsExperimentalVersion === 'boolean'
        ? { isExperimentalVersion: data.IsExperimentalVersion }
        : {}),
      ...(engineVersion ? { engineVersion } : {}),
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
  releaseAssets?: string[];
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
    releaseAssets = [],
  } = signals;

  if (engineVersion) {
    const match = engineVersion.match(/^(\d+)\.(\d+)/);
    if (match) {
      versions.add(`UE${match[1]}`);
      versions.add(`${match[1]}.${Number(match[2])}`);
    }
  }

  if (requiredPlugins.some((p) => UE4_ONLY_PLUGINS.has(p)) && !versions.has('UE5')) {
    versions.add('UE4');
  }

  const combinedText = [description, topics.join(' '), releaseAssets.join(' '), readme ?? ''].join('\n');
  const textMatches = combinedText.matchAll(/\b(?:UE|Unreal\s+Engine)\s*([45](?:\.\d+)?)\b/gi);
  for (const m of textMatches) {
    const ver = m[1];
    if (ver.includes('.')) {
      const [maj, min] = ver.split('.');
      versions.add(`UE${maj}`);
      versions.add(`${maj}.${Number(min)}`);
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

  // Drop generic UE5/UE4 when specific 5.x/4.x versions are already known
  const list = Array.from(versions);
  if (list.some((v) => /^5\.\d+$/.test(v))) versions.delete('UE5');
  if (list.some((v) => /^4\.\d+$/.test(v))) versions.delete('UE4');

  return Array.from(versions);
}

/** Normalize UE version tags (e.g. "5.00" -> "5.0") and deduplicate. */
export function normalizeUeVersions(versions: string[]): string[] {
  const out = new Set<string>();
  for (const raw of versions) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const dotMatch = trimmed.match(/^(\d+)\.(\d+)/);
    if (dotMatch) {
      out.add(`${dotMatch[1]}.${Number(dotMatch[2])}`);
      continue;
    }
    const majorMatch = trimmed.match(/^UE(\d+)$/i);
    if (majorMatch) {
      out.add(`UE${majorMatch[1]}`);
      continue;
    }
    out.add(trimmed);
  }
  return Array.from(out);
}
