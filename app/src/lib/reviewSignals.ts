import type { ReviewSignal } from './types.js';

/** Standard Epic Games / Unreal Engine built-in plugins that don't indicate a 3rd-party dependency. */
export const BUILT_IN_UE_PLUGINS = new Set<string>([
  'OnlineSubsystem',
  'OnlineSubsystemUtils',
  'OnlineSubsystemNull',
  'OnlineSubsystemSteam',
  'Niagara',
  'GameplayAbilities',
  'GameplayTags',
  'GameplayTasks',
  'EnhancedInput',
  'CommonUI',
  'CommonInput',
  'ControlRig',
  'MotionWarping',
  'PCG',
  'StructUtils',
  'StateTree',
  'MassEntity',
  'MassGameplay',
  'Paper2D',
  'ChaosVehiclesPlugin',
  'GeometryScripting',
  'ModelingToolsEditorMode',
  'PythonScriptPlugin',
  'EditorScriptingUtilities',
  'WebBrowserWidget',
  'HTTP',
  'JsonBlueprintUtilities',
  'ModularGameplay',
  'GameFeatures',
  'DataValidation',
  'AssetManagerEditor',
  'AudioModulation',
  'Metasound',
  'MovieRenderPipeline',
  'SequencerScripting',
  'LevelSequenceEditor',
  'ReplicationGraph',
  'NetCore',
  'AIModule',
  'NavigationSystem',
  'UMG',
  'Slate',
  'SlateCore',
  'RenderDocPlugin',
]);

export interface ReviewSignalInput {
  name: string;
  description?: string | null;
  readmeText?: string | null;
  homepage?: string | null;
  license?: string | null;
  upluginPlugins?: string[];
  isFork?: boolean;
  forkParent?: string | null;
}

function snippetAround(text: string, match: RegExpMatchArray): string {
  const idx = match.index ?? 0;
  const start = Math.max(0, idx - 24);
  const end = Math.min(text.length, idx + match[0].length + 48);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

/**
 * Detect algorithmic review signals indicating a plugin may require an external
 * commercial product, closed-source backend, paid account, or royalty EULA.
 */
export function detectReviewSignals(input: ReviewSignalInput): ReviewSignal[] {
  const signals: ReviewSignal[] = [];
  const desc = (input.description ?? '').trim();
  const readme = (input.readmeText ?? '').trim();
  const combined = `${input.name}\n${desc}\n${readme.slice(0, 6000)}`;

  // 1. Royalty / EULA / Custom license terms in README or description
  const royaltyRe =
    /\b(?:revenue royalty|royalty obligations?|royalty eula|end user license agreement|custom license)\b/i;
  const royaltyMatch = combined.match(royaltyRe);
  if (royaltyMatch) {
    signals.push({
      code: 'royalty-eula',
      label: 'Royalty / Custom EULA',
      evidence: snippetAround(combined, royaltyMatch),
    });
  }

  // 2. Non-OSI / custom license detected by GitHub
  if (input.license === 'NOASSERTION') {
    signals.push({
      code: 'custom-license',
      label: 'Custom License (NOASSERTION)',
      evidence: 'GitHub reports NOASSERTION — check LICENSE for EULA or commercial terms.',
    });
  }

  // 3. Account / API key / subscription requirement
  const accountRe =
    /\b(?:register for (?:a|an)\s+[a-z0-9_-]+\s+account|requires?\s+(?:a|an)\s+[a-z0-9_-]+\s+(?:account|api key|subscription)|browser-to-editor bridge)\b/i;
  const accountMatch = combined.match(accountRe);
  if (accountMatch) {
    signals.push({
      code: 'external-account',
      label: 'External Account / Service',
      evidence: snippetAround(combined, accountMatch),
    });
  }

  // 4. Companion / bridge / importer for an external product or backend
  const bridgeRe =
    /\b(?:(?:importer|bridge|connector|companion|wrapper)\s+for\s+[a-z0-9_.-]+|importing\b.{0,40}\btransfers?|to support the\s+[a-z0-9_ -]{2,40}\s+backend|transfers?\s+from\s+[a-z0-9_ -]{2,30}|browser-to-editor bridge)\b/i;
  const bridgeMatch = combined.match(bridgeRe);
  if (bridgeMatch) {
    const homepageNote = input.homepage ? ` (${input.homepage})` : '';
    signals.push({
      code: 'companion-bridge',
      label: 'Companion / Bridge Plugin',
      evidence: `${snippetAround(combined, bridgeMatch)}${homepageNote}`,
    });
  }

  // 5. Non-Engine .uplugin dependency
  const thirdPartyDeps = (input.upluginPlugins ?? []).filter(
    (p) => p && !BUILT_IN_UE_PLUGINS.has(p),
  );
  if (thirdPartyDeps.length > 0) {
    signals.push({
      code: 'third-party-plugin-dep',
      label: '3rd-Party Plugin Dependency',
      evidence: `Requires plugin(s): ${thirdPartyDeps.slice(0, 4).join(', ')}`,
    });
  }

  // 6. GitHub fork (potential misattribution / duplicate unless significantly diverged)
  if (input.isFork) {
    signals.push({
      code: 'fork-repo',
      label: 'GitHub Fork',
      evidence: input.forkParent
        ? `Fork of ${input.forkParent} — verify significant upstream additions & proper attribution.`
        : 'GitHub fork — verify significant upstream additions & proper attribution.',
    });
  }

  return signals;
}
