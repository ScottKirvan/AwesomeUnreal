import type {
  CatalogResource,
  CodeReviewBucketId,
  CodeReviewFinding,
  CodeReviewReport,
  CodeReviewScoreBucket,
} from './types.js';

export interface CheckoutFile {
  path: string;
  content?: string;
  symlinkTarget?: string;
}

export interface GitHistoryMetrics {
  totalCommits: number;
  top3CommitShare: number;
  churnRatio: number;
  busFactor: number;
}

export interface ExternalToolResults {
  gitleaksFindings?: number;
  osvVulns?: number;
  clangFormatIssues?: number;
  cppcheckIssues?: number;
  lizardComplexFns?: number;
  jscpdDupPercent?: number;
  scorecardScore?: number;
}

export interface CheckoutMeta {
  license?: string | null;
  isArchived?: boolean;
  isFork?: boolean;
  lastPushedAt?: string | null;
  hasRelease?: boolean;
  contributorCount?: number;
  medianResponseHours?: number | null;
  botClosedRatio?: number | null;
  staleUeFixPrCount?: number;
  activeForksAhead?: number;
  gitHistory?: GitHistoryMetrics;
  externalTools?: ExternalToolResults;
  nowMs?: number;
}

export interface CatalogTreeExtras {
  treePaths?: string[];
  hasPreOrPostBuildSteps?: boolean;
  buildCsContents?: string[];
  nowMs?: number;
}

const BUCKET_LABELS: Record<CodeReviewBucketId, string> = {
  safety: 'Safety',
  style: 'UE Style',
  quality: 'Code Quality',
  health: 'Repo Health',
};

const BINARY_OR_SCRIPT_RE = /\.(?:dll|exe|so|dylib|lib|a|bat|ps1|sh|py)$/i;
const THIRD_PARTY_PATH_RE = /(?:^|\/)ThirdParty\//i;
const BUILD_ARTIFACT_DIR_RE = /(?:^|\/)(?:Binaries|Intermediate|Saved|DerivedDataCache)\//i;
const TEST_FILE_RE = /(?:^|\/)(?:Tests?|\.github\/workflows)\//i;
const CI_WORKFLOW_RE = /^\.github\/workflows\/.+\.ya?ml$/i;
const UE_TEST_FILE_RE = /(?:^|\/)Tests?\//i;

const ALLAR_PREFIX_RE =
  /^(?:T|M|MI|MF|MPC|PM|SM|SK|SKEL|PHYS|BP|WBP|ABP|BPI|BI|E|F|S|A|AC|SC|GM|GS|PS|PC|HUD|DT|DA|CT|NS|NP|CS|MT|SND|SCW|LS|L|UMG)_/;

const BUILD_CS_CAPABILITIES: Array<{ re: RegExp; rule: string; label: string; penalty: number }> = [
  {
    re: /\b(?:System\.Diagnostics\.Process|ProcessStartInfo|Process\.Start)\b/,
    rule: 'buildcs-process-spawn',
    label: 'Process execution in Build.cs',
    penalty: 35,
  },
  {
    re: /\b(?:HttpClient|WebClient|WebRequest|System\.Net\.Sockets)\b/,
    rule: 'buildcs-network',
    label: 'Network access in Build.cs',
    penalty: 25,
  },
  {
    re: /\b(?:Microsoft\.Win32\.Registry|DllImport|Assembly\.Load|Environment\.GetEnvironmentVariable)\b/,
    rule: 'buildcs-host-tamper',
    label: 'Registry, DllImport, Assembly.Load, or env probing in Build.cs',
    penalty: 25,
  },
  {
    re: /\b(?:File\.(?:WriteAllText|WriteAllBytes|AppendAllText|Copy|Move|Delete)|Directory\.(?:CreateDirectory|Delete)|StreamWriter)\b/,
    rule: 'buildcs-file-write',
    label: 'File or directory write/delete operations in Build.cs',
    penalty: 20,
  },
];

const CPP_SAFETY_CAPABILITIES: Array<{ re: RegExp; rule: string; label: string; penalty: number }> = [
  {
    re: /\b(?:FPlatformProcess::CreateProc|FPlatformProcess::ExecProcess|ShellExecute|CreateProcess|popen\s*\(|system\s*\()\b/,
    rule: 'cpp-process-exec',
    label: 'Process or shell execution in C++',
    penalty: 30,
  },
  {
    re: /\b(?:LoadLibrary|GetProcAddress|dlopen|dlsym)\b/,
    rule: 'cpp-dynamic-load',
    label: 'Dynamic library loading (LoadLibrary/dlopen)',
    penalty: 20,
  },
  {
    re: /\b(?:FHttpModule|WinHttp|curl_easy_init|ISocketSubsystem|connect\s*\(|socket\s*\()\b/,
    rule: 'cpp-network',
    label: 'Network, HTTP, or raw socket calls in C++',
    penalty: 12,
  },
  {
    re: /(?:FPlatformMisc::GetEnvironmentVariable|\.ssh\b|\\AppData\\|\\LocalAppData\\|USERPROFILE)/i,
    rule: 'cpp-host-paths',
    label: 'Probes environment variables or sensitive host paths',
    penalty: 25,
  },
  {
    re: /(?:[A-Za-z0-9+/]{120,}={0,2}|(?:0x[0-9a-fA-F]{2}\s*,\s*){32,})/,
    rule: 'cpp-evasion-blob',
    label: 'Long encoded base64 or hex byte array detected',
    penalty: 20,
  },
];

const TYPO_PROSE_LEAK_RE = /[\u2014\u2013\u2018\u2019\u201c\u201d\u2026]/g;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u;
const STEP_NARRATION_RE = /\/\/\s*(?:Step\s*\d+[:.]|First,|Next,|Finally,)/i;
const ASCII_BANNER_RE = /\/\/\s*[=\-*#]{12,}/;
const MARKDOWN_IN_COMMENT_RE = /`[A-Za-z_][A-Za-z0-9_]*`|\*\*[^*]+\*\*/;

/**
 * Strips C/C++/C# comments so code-structure and capability rules don't false-positive on docs.
 * Preserves newlines so line-based checks stay aligned.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

/** Extracts comment text (full-line and trailing inline `//` comments) for prose/TODO checks. */
function extractComments(source: string): string[] {
  const comments: string[] = [];
  const lines = source.split(/\r?\n/);
  let inBlock = false;
  for (const line of lines) {
    if (inBlock) {
      comments.push(line);
      if (line.includes('*/')) inBlock = false;
      continue;
    }
    const blockStart = line.indexOf('/*');
    const lineComment = line.indexOf('//');
    if (blockStart !== -1 && (lineComment === -1 || blockStart < lineComment)) {
      comments.push(line.slice(blockStart));
      if (!line.includes('*/', blockStart + 2)) inBlock = true;
    } else if (lineComment !== -1) {
      comments.push(line.slice(lineComment));
    }
  }
  return comments;
}

function tokenizeWords(text: string): Set<string> {
  return new Set(
    text
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((w) => w.length >= 3),
  );
}

function countRestatingComments(source: string): number {
  const lines = source.split(/\r?\n/);
  let hits = 0;
  for (let i = 0; i < lines.length - 1; i += 1) {
    const line = lines[i].trim();
    if (!line.startsWith('//')) continue;
    const next = lines[i + 1].trim();
    if (!next || next.startsWith('//') || next === '{' || next === '}') continue;
    const cWords = tokenizeWords(line.slice(2));
    const codeWords = tokenizeWords(next);
    if (cWords.size < 2 || codeWords.size === 0) continue;
    let overlap = 0;
    for (const w of cWords) {
      if (codeWords.has(w)) overlap += 1;
    }
    if (overlap / cWords.size >= 0.6) {
      hits += 1;
    }
  }
  return hits;
}

export function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Smooth red -> amber -> green color for a 0..100 score. */
export function scoreColor(score: number): string {
  const s = clampScore(score);
  const hue = Math.round((s / 100) * 120);
  return `hsl(${hue}, 74%, 45%)`;
}

function finalizeBuckets(findings: CodeReviewFinding[]): CodeReviewScoreBucket[] {
  const order: CodeReviewBucketId[] = ['safety', 'style', 'quality', 'health'];
  return order.map((id) => {
    const bucketFindings = findings.filter((f) => f.bucket === id);
    const totalPenalty = bucketFindings.reduce((sum, f) => sum + f.penalty, 0);
    const score = clampScore(100 - totalPenalty);
    if (bucketFindings.length === 0) {
      bucketFindings.push({
        bucket: id,
        severity: 'pass',
        rule: `${id}-clean`,
        message: `No ${BUCKET_LABELS[id].toLowerCase()} issues flagged.`,
        penalty: 0,
      });
    }
    return {
      id,
      label: BUCKET_LABELS[id],
      score,
      findings: bucketFindings,
    };
  });
}

function scanBuildCsContent(content: string, filePath: string, findings: CodeReviewFinding[]) {
  const codeOnly = stripComments(content);
  for (const cap of BUILD_CS_CAPABILITIES) {
    if (cap.re.test(codeOnly)) {
      findings.push({
        bucket: 'safety',
        severity: 'fail',
        rule: cap.rule,
        message: cap.label,
        evidence: filePath,
        penalty: cap.penalty,
      });
    }
  }
}

function evaluateRepoHealthFromMeta(
  meta: CheckoutMeta,
  treePaths: string[],
  findings: CodeReviewFinding[],
  requireMeta = false,
) {
  const hasMeta =
    meta.license !== undefined ||
    meta.isArchived !== undefined ||
    meta.lastPushedAt !== undefined ||
    meta.hasRelease !== undefined;

  if (requireMeta && !hasMeta) {
    findings.push({
      bucket: 'health',
      severity: 'warn',
      rule: 'repo-metadata-missing',
      message: 'GitHub repository metadata (license, push date, archived, releases) not supplied.',
      penalty: 20,
    });
  } else {
    if (!meta.license) {
      findings.push({
        bucket: 'health',
        severity: 'warn',
        rule: 'license-missing',
        message: 'No OSS license detected.',
        penalty: 25,
      });
    } else if (meta.license === 'NOASSERTION') {
      findings.push({
        bucket: 'health',
        severity: 'warn',
        rule: 'license-custom',
        message: 'Custom / non-OSI license (NOASSERTION).',
        penalty: 15,
      });
    } else {
      findings.push({
        bucket: 'health',
        severity: 'pass',
        rule: 'license-clear',
        message: `License: ${meta.license}.`,
        penalty: 0,
      });
    }

    if (meta.isArchived) {
      findings.push({
        bucket: 'health',
        severity: 'fail',
        rule: 'repo-archived',
        message: 'Repository is archived upstream.',
        penalty: 40,
      });
    }

    if (meta.isFork) {
      findings.push({
        bucket: 'health',
        severity: 'info',
        rule: 'repo-fork',
        message: 'Repository is a GitHub fork — verify against upstream fork rules.',
        penalty: 10,
      });
    }

    if (meta.lastPushedAt) {
      const pushedMs = Date.parse(meta.lastPushedAt);
      const nowMs = meta.nowMs ?? Date.now();
      if (Number.isFinite(pushedMs)) {
        const daysOld = Math.round((nowMs - pushedMs) / 86_400_000);
        if (daysOld > 730) {
          findings.push({
            bucket: 'health',
            severity: 'warn',
            rule: 'repo-stale-2y',
            message: `No commits in ${daysOld} days (> 2 years).`,
            penalty: 25,
          });
        } else if (daysOld > 365) {
          findings.push({
            bucket: 'health',
            severity: 'info',
            rule: 'repo-stale-1y',
            message: `No commits in ${daysOld} days (> 1 year).`,
            penalty: 10,
          });
        } else {
          findings.push({
            bucket: 'health',
            severity: 'pass',
            rule: 'repo-active',
            message: `Last commit ${daysOld} day(s) ago.`,
            penalty: 0,
          });
        }
      }
    }

    if (meta.hasRelease === false) {
      findings.push({
        bucket: 'health',
        severity: 'info',
        rule: 'no-releases',
        message: 'No tagged GitHub releases published.',
        penalty: 5,
      });
    } else if (meta.hasRelease === true) {
      findings.push({
        bucket: 'health',
        severity: 'pass',
        rule: 'has-releases',
        message: 'Tagged GitHub releases published.',
        penalty: 0,
      });
    }

    if (typeof meta.medianResponseHours === 'number') {
      if (meta.medianResponseHours > 336) {
        findings.push({
          bucket: 'health',
          severity: 'warn',
          rule: 'slow-maintainer-response',
          message: `Median issue/PR response time is ${Math.round(meta.medianResponseHours / 24)} days.`,
          penalty: 15,
        });
      } else {
        findings.push({
          bucket: 'health',
          severity: 'pass',
          rule: 'responsive-maintainer',
          message: `Median issue/PR response time is ${Math.round(meta.medianResponseHours)}h.`,
          penalty: 0,
        });
      }
    }

    if (typeof meta.botClosedRatio === 'number' && meta.botClosedRatio > 0.5) {
      findings.push({
        bucket: 'health',
        severity: 'warn',
        rule: 'stale-bot-theater',
        message: `${Math.round(meta.botClosedRatio * 100)}% of closed issues were closed by bots.`,
        penalty: 10,
      });
    }

    if (typeof meta.staleUeFixPrCount === 'number' && meta.staleUeFixPrCount > 0) {
      findings.push({
        bucket: 'health',
        severity: 'warn',
        rule: 'unmerged-ue-fix-prs',
        message: `${meta.staleUeFixPrCount} open PR(s) look like unmerged UE compatibility fixes.`,
        penalty: Math.min(20, meta.staleUeFixPrCount * 5),
      });
    }

    if (typeof meta.activeForksAhead === 'number' && meta.activeForksAhead > 0) {
      findings.push({
        bucket: 'health',
        severity: 'info',
        rule: 'active-forks-ahead',
        message: `${meta.activeForksAhead} recently updated fork(s) active ahead/outside upstream.`,
        penalty: Math.min(15, meta.activeForksAhead * 5),
      });
    }
  }

  const hasCi = treePaths.some((p) => CI_WORKFLOW_RE.test(p));
  if (treePaths.length > 0 && !hasCi) {
    findings.push({
      bucket: 'health',
      severity: 'info',
      rule: 'ci-missing',
      message: 'No GitHub Actions CI workflows found.',
      penalty: 10,
    });
  } else if (hasCi) {
    findings.push({
      bucket: 'health',
      severity: 'pass',
      rule: 'ci-present',
      message: 'GitHub Actions CI workflow(s) present.',
      penalty: 0,
    });
  }

  if (treePaths.length > 0) {
    const hasChangelog = treePaths.some((p) => /(?:^|\/)changelog(?:\.md)?$/i.test(p));
    if (!hasChangelog) {
      findings.push({
        bucket: 'health',
        severity: 'info',
        rule: 'changelog-missing',
        message: 'No CHANGELOG file found.',
        penalty: 5,
      });
    } else {
      findings.push({
        bucket: 'health',
        severity: 'pass',
        rule: 'changelog-present',
        message: 'CHANGELOG file present.',
        penalty: 0,
      });
    }
  }
}

/**
 * Full static vetting scan over a local/checked-out plugin directory (no UBT/Editor).
 */
export function scorePluginCheckout(
  files: CheckoutFile[],
  meta: CheckoutMeta = {},
): CodeReviewReport {
  const findings: CodeReviewFinding[] = [];
  const treePaths = files.map((f) => f.path.replace(/\\/g, '/'));

  const escapingSymlinks = files.filter(
    (f) => f.symlinkTarget && (f.symlinkTarget.startsWith('/') || f.symlinkTarget.includes('..')),
  );
  findings.push(
    escapingSymlinks.length > 0
      ? {
          bucket: 'safety',
          severity: 'fail',
          rule: 'symlink-escape',
          message: `Found ${escapingSymlinks.length} symlink(s) escaping plugin directory.`,
          evidence: escapingSymlinks[0].path,
          penalty: 35,
        }
      : {
          bucket: 'safety',
          severity: 'pass',
          rule: 'symlink-escape',
          message: '0 escaping symlinks detected.',
          penalty: 0,
        },
  );

  const binaryHits = treePaths.filter((p) => BINARY_OR_SCRIPT_RE.test(p));
  const nonThirdPartyBinaries = binaryHits.filter((p) => !THIRD_PARTY_PATH_RE.test(p));
  const thirdPartyBinaries = binaryHits.filter((p) => THIRD_PARTY_PATH_RE.test(p));

  if (nonThirdPartyBinaries.length > 0) {
    findings.push({
      bucket: 'safety',
      severity: 'fail',
      rule: 'unexpected-binaries',
      message: `Found ${nonThirdPartyBinaries.length} prebuilt binary or script file(s) outside ThirdParty/.`,
      evidence: nonThirdPartyBinaries.slice(0, 4).join(', '),
      penalty: Math.min(45, 20 + nonThirdPartyBinaries.length * 5),
    });
  } else if (thirdPartyBinaries.length > 0) {
    findings.push({
      bucket: 'safety',
      severity: 'warn',
      rule: 'thirdparty-binaries',
      message: `Found ${thirdPartyBinaries.length} binary/script file(s) inside ThirdParty/.`,
      evidence: thirdPartyBinaries.slice(0, 4).join(', '),
      penalty: 10,
    });
  } else {
    findings.push({
      bucket: 'safety',
      severity: 'pass',
      rule: 'unexpected-binaries',
      message: '0 prebuilt binaries or shell/Python scripts found.',
      penalty: 0,
    });
  }

  const hasGitmodules = treePaths.some((p) => /(?:^|\/)\.gitmodules$/i.test(p));
  findings.push(
    hasGitmodules
      ? {
          bucket: 'safety',
          severity: 'warn',
          rule: 'gitmodules-present',
          message: 'Contains .gitmodules external submodule references.',
          penalty: 10,
        }
      : {
          bucket: 'safety',
          severity: 'pass',
          rule: 'gitmodules-present',
          message: 'No .gitmodules external submodules.',
          penalty: 0,
        },
  );

  const artifactDirs = treePaths.filter((p) => BUILD_ARTIFACT_DIR_RE.test(p));
  findings.push(
    artifactDirs.length > 0
      ? {
          bucket: 'style',
          severity: 'warn',
          rule: 'committed-build-artifacts',
          message: 'Build artifacts (Binaries/Intermediate/Saved) committed to repo.',
          evidence: artifactDirs[0],
          penalty: 25,
        }
      : {
          bucket: 'style',
          severity: 'pass',
          rule: 'committed-build-artifacts',
          message: 'No Binaries/Intermediate/Saved artifacts committed.',
          penalty: 0,
        },
  );

  const uassetFiles = treePaths.filter((p) => /(?:^|\/)Content\/.+\.uasset$/i.test(p));
  if (uassetFiles.length > 0) {
    const badAssets = uassetFiles.filter((p) => !ALLAR_PREFIX_RE.test(p.split('/').pop() ?? ''));
    findings.push(
      badAssets.length > 0
        ? {
            bucket: 'style',
            severity: 'info',
            rule: 'uasset-naming',
            message: `${badAssets.length} of ${uassetFiles.length} .uasset file(s) lack standard Allar prefixes (T_, M_, SM_, BP_).`,
            evidence: badAssets[0],
            penalty: Math.min(15, Math.ceil((badAssets.length / uassetFiles.length) * 15)),
          }
        : {
            bucket: 'style',
            severity: 'pass',
            rule: 'uasset-naming',
            message: `All ${uassetFiles.length} .uasset filename(s) follow prefix conventions.`,
            penalty: 0,
          },
    );
  }

  let hasTests = treePaths.some((p) => UE_TEST_FILE_RE.test(p));
  let logTempCount = 0;
  let customLogCategoryCount = 0;
  let tryCatchCount = 0;
  let typoLeakCount = 0;
  let todoCount = 0;
  let restatingCommentCount = 0;
  let stepNarrationCount = 0;
  let markdownOrEmojiCount = 0;
  let defensiveTheaterCount = 0;
  let tickAllocCount = 0;
  let rawUObjectPtrCount = 0;
  let engineHeaderIncludeCount = 0;
  let missingPragmaOnceCount = 0;
  let generatedHeaderOrderCount = 0;
  let badBoolNameCount = 0;
  let rawPrimitiveCount = 0;
  let missingPchUsageCount = 0;
  let precompiledWithoutSourceCount = 0;

  for (const file of files) {
    const normPath = file.path.replace(/\\/g, '/');
    const content = file.content ?? '';
    if (!content) continue;

    if (/\.uplugin$/i.test(normPath)) {
      try {
        const parsed = JSON.parse(content) as Record<string, unknown>;
        if (parsed.PreBuildSteps || parsed.PostBuildSteps) {
          findings.push({
            bucket: 'safety',
            severity: 'fail',
            rule: 'uplugin-build-steps',
            message: '.uplugin defines PreBuildSteps or PostBuildSteps shell hooks.',
            evidence: normPath,
            penalty: 40,
          });
        } else {
          findings.push({
            bucket: 'safety',
            severity: 'pass',
            rule: 'uplugin-build-steps',
            message: '.uplugin has no PreBuildSteps/PostBuildSteps hooks.',
            penalty: 0,
          });
        }
        const modules = Array.isArray(parsed.Modules)
          ? (parsed.Modules as Array<{ Type?: string; Name?: string }>)
          : [];
        const programMods = modules.filter((m) => m?.Type === 'Program');
        if (programMods.length > 0) {
          findings.push({
            bucket: 'safety',
            severity: 'warn',
            rule: 'uplugin-program-module',
            message: `.uplugin declares Program module(s): ${programMods.map((m) => m.Name ?? 'unknown').join(', ')}.`,
            evidence: normPath,
            penalty: 15,
          });
        }
        const engVer = typeof parsed.EngineVersion === 'string' ? parsed.EngineVersion : '';
        if (engVer && /^5\.[0-2]\b/.test(engVer)) {
          findings.push({
            bucket: 'health',
            severity: 'info',
            rule: 'uplugin-engine-drift',
            message: `.uplugin targets older UE version (${engVer}).`,
            evidence: normPath,
            penalty: 10,
          });
        }
      } catch {
        findings.push({
          bucket: 'style',
          severity: 'warn',
          rule: 'uplugin-invalid-json',
          message: '.uplugin file is not valid JSON.',
          evidence: normPath,
          penalty: 20,
        });
      }
    }

    if (/\.Build\.cs$/i.test(normPath) || /\.Target\.cs$/i.test(normPath)) {
      scanBuildCsContent(content, normPath, findings);
      const codeOnly = stripComments(content);
      if (/\.Build\.cs$/i.test(normPath)) {
        if (!/\bPCHUsage\b/.test(codeOnly)) {
          missingPchUsageCount += 1;
        }
        if (/bUsePrecompiled\s*=\s*true/.test(codeOnly)) {
          precompiledWithoutSourceCount += 1;
        }
      }
    }

    if (/\.(?:h|hpp|cpp|inl)$/i.test(normPath)) {
      const codeOnly = stripComments(content);
      const commentLines = extractComments(content);

      if (/\bIMPLEMENT_(?:SIMPLE|COMPLEX)_AUTOMATION_TEST\b/.test(codeOnly)) {
        hasTests = true;
      }

      for (const cap of CPP_SAFETY_CAPABILITIES) {
        if (cap.re.test(codeOnly)) {
          findings.push({
            bucket: 'safety',
            severity: 'warn',
            rule: cap.rule,
            message: cap.label,
            evidence: normPath,
            penalty: cap.penalty,
          });
        }
      }

      if (/\.h$/i.test(normPath)) {
        if (!/#pragma\s+once/.test(codeOnly)) {
          missingPragmaOnceCount += 1;
        }
        const genMatch = codeOnly.match(/#include\s+"[^"]+\.generated\.h"/);
        if (genMatch && genMatch.index !== undefined) {
          const afterGen = codeOnly.slice(genMatch.index + genMatch[0].length);
          if (/#include\s+/.test(afterGen)) {
            generatedHeaderOrderCount += 1;
          }
        }
        if (/#include\s+"Engine\.h"/.test(codeOnly)) {
          engineHeaderIncludeCount += 1;
        }
        const rawPtrHits = codeOnly.match(/UPROPERTY\([^)]*\)[\s\S]{0,120}\bU[A-Z][A-Za-z0-9_]*\s*\*/g);
        if (rawPtrHits) {
          rawUObjectPtrCount += rawPtrHits.length;
        }
        const badBools = codeOnly.match(/UPROPERTY\([^)]*\)[\s\S]{0,120}\bbool\s+(?!b[A-Z])[a-zA-Z_][a-zA-Z0-9_]*/g);
        if (badBools) {
          badBoolNameCount += badBools.length;
        }
      }

      rawPrimitiveCount += (codeOnly.match(/\b(?:unsigned\s+int|unsigned\s+long|long\s+long)\b/g) ?? []).length;
      logTempCount += (codeOnly.match(/\bUE_LOG\s*\(\s*LogTemp\b/g) ?? []).length;
      customLogCategoryCount += (codeOnly.match(/\bDEFINE_LOG_CATEGORY(?:_STATIC)?\b/g) ?? []).length;
      tryCatchCount += (codeOnly.match(/\btry\s*\{/g) ?? []).length;
      defensiveTheaterCount += (codeOnly.match(/\bif\s*\(\s*!?\s*this\s*\)|\belse\s*\{\s*\}/g) ?? []).length;

      const tickMatch = codeOnly.match(/::Tick(?:Component)?\s*\([^)]*\)\s*\{[\s\S]{0,1200}\}/);
      if (tickMatch && /\b(?:NewObject|SpawnActor|TArray<)\b/.test(tickMatch[0])) {
        tickAllocCount += 1;
      }

      restatingCommentCount += countRestatingComments(content);
      for (const cLine of commentLines) {
        if (/\b(?:TODO|FIXME|For now, just|Example usage)\b/i.test(cLine)) {
          todoCount += 1;
        }
        if (STEP_NARRATION_RE.test(cLine)) {
          stepNarrationCount += 1;
        }
        if (EMOJI_RE.test(cLine) || ASCII_BANNER_RE.test(cLine) || MARKDOWN_IN_COMMENT_RE.test(cLine)) {
          markdownOrEmojiCount += 1;
        }
        const hits = cLine.match(TYPO_PROSE_LEAK_RE);
        if (hits) typoLeakCount += hits.length;
      }
    }
  }

  const headerCount = files.filter((f) => /\.h$/i.test(f.path)).length;
  const cppCount = files.filter((f) => /\.(?:h|hpp|cpp|inl)$/i.test(f.path)).length;
  const buildCsCount = files.filter((f) => /\.(?:Build|Target)\.cs$/i.test(f.path)).length;
  const safetyIssues = findings.filter((f) => f.bucket === 'safety' && f.penalty > 0).length;

  findings.push({
    bucket: 'safety',
    severity: safetyIssues === 0 ? 'pass' : 'info',
    rule: 'static-capability-scan',
    message: `Scanned ${buildCsCount} Build/Target.cs and ${cppCount} C++ source file(s) for process, network, file-write, registry, evasion, and dynamic-load capabilities.`,
    penalty: 0,
  });

  findings.push(
    missingPragmaOnceCount > 0
      ? {
          bucket: 'style',
          severity: 'warn',
          rule: 'missing-pragma-once',
          message: `${missingPragmaOnceCount} of ${headerCount} header(s) missing #pragma once.`,
          penalty: Math.min(20, missingPragmaOnceCount * 5),
        }
      : {
          bucket: 'style',
          severity: 'pass',
          rule: 'missing-pragma-once',
          message: `All ${headerCount} header(s) include #pragma once.`,
          penalty: 0,
        },
  );
  findings.push(
    generatedHeaderOrderCount > 0
      ? {
          bucket: 'style',
          severity: 'warn',
          rule: 'generated-header-order',
          message: `${generatedHeaderOrderCount} header(s) include headers after *.generated.h.`,
          penalty: Math.min(25, generatedHeaderOrderCount * 10),
        }
      : {
          bucket: 'style',
          severity: 'pass',
          rule: 'generated-header-order',
          message: '*.generated.h include ordering clean.',
          penalty: 0,
        },
  );
  findings.push(
    engineHeaderIncludeCount > 0
      ? {
          bucket: 'style',
          severity: 'info',
          rule: 'engine-h-include',
          message: `${engineHeaderIncludeCount} header(s) include monolithic Engine.h.`,
          penalty: Math.min(15, engineHeaderIncludeCount * 5),
        }
      : {
          bucket: 'style',
          severity: 'pass',
          rule: 'engine-h-include',
          message: 'No monolithic Engine.h header includes.',
          penalty: 0,
        },
  );
  findings.push(
    rawUObjectPtrCount > 0
      ? {
          bucket: 'style',
          severity: 'info',
          rule: 'raw-uobject-ptr',
          message: `${rawUObjectPtrCount} raw UObject* UPROPERTY field(s) instead of TObjectPtr<>.`,
          penalty: Math.min(20, rawUObjectPtrCount * 3),
        }
      : {
          bucket: 'style',
          severity: 'pass',
          rule: 'raw-uobject-ptr',
          message: 'No raw UObject* UPROPERTY drift detected.',
          penalty: 0,
        },
  );
  if (badBoolNameCount > 0) {
    findings.push({
      bucket: 'style',
      severity: 'info',
      rule: 'epic-bool-prefix',
      message: `${badBoolNameCount} UPROPERTY bool field(s) missing 'b' prefix.`,
      penalty: Math.min(10, badBoolNameCount * 2),
    });
  }
  if (rawPrimitiveCount > 0) {
    findings.push({
      bucket: 'style',
      severity: 'info',
      rule: 'non-portable-primitives',
      message: `${rawPrimitiveCount} non-UE primitive type(s) (unsigned int/long) instead of uint32/int64.`,
      penalty: Math.min(10, rawPrimitiveCount * 2),
    });
  }
  if (missingPchUsageCount > 0) {
    findings.push({
      bucket: 'style',
      severity: 'info',
      rule: 'missing-pch-usage',
      message: `${missingPchUsageCount} Build.cs file(s) omit explicit PCHUsage.`,
      penalty: 5,
    });
  }
  if (precompiledWithoutSourceCount > 0) {
    findings.push({
      bucket: 'style',
      severity: 'warn',
      rule: 'precompiled-flag',
      message: `${precompiledWithoutSourceCount} Build.cs file(s) set bUsePrecompiled = true.`,
      penalty: 10,
    });
  }

  findings.push(
    tryCatchCount > 0
      ? {
          bucket: 'quality',
          severity: 'fail',
          rule: 'cpp-try-catch',
          message: `Found ${tryCatchCount} C++ try/catch block(s) (exceptions are disabled by default in UE).`,
          penalty: Math.min(35, tryCatchCount * 15),
        }
      : {
          bucket: 'quality',
          severity: 'pass',
          rule: 'cpp-try-catch',
          message: '0 C++ try/catch blocks found.',
          penalty: 0,
        },
  );
  findings.push(
    logTempCount >= 3 && customLogCategoryCount === 0
      ? {
          bucket: 'quality',
          severity: 'warn',
          rule: 'logtemp-spam',
          message: `Uses LogTemp ${logTempCount} times without a dedicated DEFINE_LOG_CATEGORY.`,
          penalty: 20,
        }
      : {
          bucket: 'quality',
          severity: 'pass',
          rule: 'logtemp-spam',
          message: `Logging hygiene clean (${logTempCount} LogTemp, ${customLogCategoryCount} custom log categories).`,
          penalty: 0,
        },
  );
  findings.push(
    typoLeakCount >= 3
      ? {
          bucket: 'quality',
          severity: 'info',
          rule: 'comment-prose-leak',
          message: `Found ${typoLeakCount} non-ASCII typographic punctuation marks (em-dashes/smart quotes) in comments.`,
          penalty: Math.min(15, typoLeakCount * 2),
        }
      : {
          bucket: 'quality',
          severity: 'pass',
          rule: 'comment-prose-leak',
          message: `Comment typography clean (${typoLeakCount} non-ASCII prose marks).`,
          penalty: 0,
        },
  );
  if (restatingCommentCount >= 3) {
    findings.push({
      bucket: 'quality',
      severity: 'info',
      rule: 'restating-comments',
      message: `${restatingCommentCount} comment(s) restate the adjacent line's identifiers.`,
      penalty: Math.min(15, restatingCommentCount * 2),
    });
  }
  if (stepNarrationCount >= 2) {
    findings.push({
      bucket: 'quality',
      severity: 'info',
      rule: 'step-narration-comments',
      message: `Found ${stepNarrationCount} step-narration comments (// Step 1:, // First, ...).`,
      penalty: Math.min(12, stepNarrationCount * 3),
    });
  }
  if (markdownOrEmojiCount >= 3) {
    findings.push({
      bucket: 'quality',
      severity: 'info',
      rule: 'comment-markdown-emoji',
      message: `Found ${markdownOrEmojiCount} comment(s) with Markdown/emoji/banner clutter.`,
      penalty: Math.min(10, markdownOrEmojiCount * 2),
    });
  }
  if (defensiveTheaterCount > 0) {
    findings.push({
      bucket: 'quality',
      severity: 'warn',
      rule: 'defensive-theater',
      message: `Found ${defensiveTheaterCount} if(this) or empty else{} block(s).`,
      penalty: Math.min(15, defensiveTheaterCount * 5),
    });
  }
  if (tickAllocCount > 0) {
    findings.push({
      bucket: 'quality',
      severity: 'warn',
      rule: 'tick-allocations',
      message: `Found ${tickAllocCount} Tick() method(s) allocating/spawning objects.`,
      penalty: 15,
    });
  }
  findings.push(
    todoCount >= 4
      ? {
          bucket: 'quality',
          severity: 'info',
          rule: 'placeholder-todos',
          message: `Found ${todoCount} placeholder TODO/FIXME comments.`,
          penalty: Math.min(15, todoCount * 2),
        }
      : {
          bucket: 'quality',
          severity: 'pass',
          rule: 'placeholder-todos',
          message: `Placeholder comment count acceptable (${todoCount} TODO/FIXME).`,
          penalty: 0,
        },
  );
  if (cppCount > 0) {
    findings.push(
      hasTests
        ? {
            bucket: 'quality',
            severity: 'pass',
            rule: 'automation-tests',
            message: 'UE Automation tests or Tests/ directory present.',
            penalty: 0,
          }
        : {
            bucket: 'quality',
            severity: 'info',
            rule: 'no-automation-tests',
            message: 'No UE Automation tests or Tests/ directory detected.',
            penalty: 10,
          },
    );
  }

  if (meta.gitHistory) {
    const gh = meta.gitHistory;
    if (gh.totalCommits > 0 && gh.top3CommitShare >= 0.85) {
      findings.push({
        bucket: 'quality',
        severity: 'warn',
        rule: 'git-big-bang-commits',
        message: `${Math.round(gh.top3CommitShare * 100)}% of lines were committed in top 3 commits.`,
        penalty: 15,
      });
    } else if (gh.totalCommits > 0) {
      findings.push({
        bucket: 'quality',
        severity: 'pass',
        rule: 'git-incremental-history',
        message: `${gh.totalCommits} commits in git history.`,
        penalty: 0,
      });
    }
    if (gh.churnRatio > 0.6 && gh.totalCommits >= 5) {
      findings.push({
        bucket: 'quality',
        severity: 'info',
        rule: 'git-high-churn',
        message: `High git line churn ratio (${gh.churnRatio.toFixed(2)} deleted/added).`,
        penalty: 10,
      });
    }
    if (gh.busFactor > 0) {
      findings.push({
        bucket: 'health',
        severity: gh.busFactor === 1 ? 'info' : 'pass',
        rule: 'git-bus-factor',
        message: `Bus factor: ${gh.busFactor} contributor(s) account for 50%+ of commits.`,
        penalty: gh.busFactor === 1 ? 5 : 0,
      });
    }
  }

  const tools = meta.externalTools;
  if (tools) {
    if (typeof tools.gitleaksFindings === 'number') {
      findings.push(
        tools.gitleaksFindings > 0
          ? {
              bucket: 'safety',
              severity: 'fail',
              rule: 'gitleaks-secrets',
              message: `Gitleaks detected ${tools.gitleaksFindings} secret/webhook leak(s).`,
              penalty: Math.min(45, tools.gitleaksFindings * 20),
            }
          : {
              bucket: 'safety',
              severity: 'pass',
              rule: 'gitleaks-secrets',
              message: 'Gitleaks: 0 secrets or webhooks detected.',
              penalty: 0,
            },
      );
    }
    if (typeof tools.osvVulns === 'number') {
      findings.push(
        tools.osvVulns > 0
          ? {
              bucket: 'safety',
              severity: 'warn',
              rule: 'osv-vulnerabilities',
              message: `OSV-Scanner found ${tools.osvVulns} dependency vulnerability(ies).`,
              penalty: Math.min(30, tools.osvVulns * 10),
            }
          : {
              bucket: 'safety',
              severity: 'pass',
              rule: 'osv-vulnerabilities',
              message: 'OSV-Scanner: 0 known dependency vulnerabilities.',
              penalty: 0,
            },
      );
    }
    if (typeof tools.clangFormatIssues === 'number') {
      findings.push(
        tools.clangFormatIssues > 0
          ? {
              bucket: 'style',
              severity: 'info',
              rule: 'clang-format-drift',
              message: `clang-format flagged ${tools.clangFormatIssues} formatting issue(s).`,
              penalty: Math.min(10, Math.ceil(tools.clangFormatIssues / 5)),
            }
          : {
              bucket: 'style',
              severity: 'pass',
              rule: 'clang-format-drift',
              message: 'clang-format: formatting clean.',
              penalty: 0,
            },
      );
    }
    if (typeof tools.cppcheckIssues === 'number') {
      findings.push(
        tools.cppcheckIssues > 0
          ? {
              bucket: 'quality',
              severity: 'warn',
              rule: 'cppcheck-issues',
              message: `cppcheck flagged ${tools.cppcheckIssues} static C++ issue(s).`,
              penalty: Math.min(25, tools.cppcheckIssues * 5),
            }
          : {
              bucket: 'quality',
              severity: 'pass',
              rule: 'cppcheck-issues',
              message: 'cppcheck: 0 static C++ issues.',
              penalty: 0,
            },
      );
    }
    if (typeof tools.lizardComplexFns === 'number' && tools.lizardComplexFns > 0) {
      findings.push({
        bucket: 'quality',
        severity: 'info',
        rule: 'lizard-complexity',
        message: `lizard flagged ${tools.lizardComplexFns} high-complexity function(s).`,
        penalty: Math.min(15, tools.lizardComplexFns * 3),
      });
    }
    if (typeof tools.jscpdDupPercent === 'number' && tools.jscpdDupPercent > 8) {
      findings.push({
        bucket: 'quality',
        severity: 'warn',
        rule: 'jscpd-duplication',
        message: `jscpd detected ${tools.jscpdDupPercent.toFixed(1)}% duplicated code.`,
        penalty: 15,
      });
    }
    if (typeof tools.scorecardScore === 'number') {
      findings.push({
        bucket: 'health',
        severity: tools.scorecardScore >= 6 ? 'pass' : 'info',
        rule: 'openssf-scorecard',
        message: `OpenSSF Scorecard: ${tools.scorecardScore.toFixed(1)}/10.`,
        penalty: tools.scorecardScore < 4 ? 10 : 0,
      });
    }
  }

  evaluateRepoHealthFromMeta(meta, treePaths, findings, true);

  return {
    scope: 'full',
    evaluatedAt: new Date().toISOString(),
    buckets: finalizeBuckets(findings),
  };
}

/**
 * Catalog-level tree/metadata helper (not used for full code review scores).
 */
export function scoreCatalogResource(
  resource: Pick<
    CatalogResource,
    | 'license'
    | 'isArchived'
    | 'isFork'
    | 'lastPushedAt'
    | 'defaultBranchCommittedAt'
    | 'latestRelease'
    | 'hasBuildCs'
    | 'upluginMeta'
    | 'contributors'
    | 'reviewSignals'
  >,
  extras: CatalogTreeExtras = {},
): CodeReviewReport {
  const findings: CodeReviewFinding[] = [];
  const treePaths = extras.treePaths ?? [];

  if (extras.hasPreOrPostBuildSteps) {
    findings.push({
      bucket: 'safety',
      severity: 'fail',
      rule: 'uplugin-build-steps',
      message: '.uplugin defines PreBuildSteps or PostBuildSteps shell hooks.',
      penalty: 40,
    });
  }

  const binaryHits = treePaths.filter((p) => BINARY_OR_SCRIPT_RE.test(p));
  if (binaryHits.length > 0) {
    findings.push({
      bucket: 'safety',
      severity: 'fail',
      rule: 'unexpected-binaries',
      message: `Found ${binaryHits.length} prebuilt binary or script file(s) in repo tree.`,
      evidence: binaryHits.slice(0, 4).join(', '),
      penalty: Math.min(45, 20 + binaryHits.length * 5),
    });
  }

  if (treePaths.some((p) => /(?:^|\/)\.gitmodules$/i.test(p))) {
    findings.push({
      bucket: 'safety',
      severity: 'warn',
      rule: 'gitmodules-present',
      message: 'Contains .gitmodules external submodule references.',
      penalty: 10,
    });
  }

  for (const content of extras.buildCsContents ?? []) {
    scanBuildCsContent(content, '*.Build.cs', findings);
  }

  for (const sig of resource.reviewSignals ?? []) {
    if (sig.code === 'royalty-eula' || sig.code === 'external-account') {
      findings.push({
        bucket: 'safety',
        severity: 'warn',
        rule: sig.code,
        message: sig.label,
        evidence: sig.evidence,
        penalty: 15,
      });
    }
  }

  const artifactDirs = treePaths.filter((p) => BUILD_ARTIFACT_DIR_RE.test(p));
  if (artifactDirs.length > 0) {
    findings.push({
      bucket: 'style',
      severity: 'warn',
      rule: 'committed-build-artifacts',
      message: 'Build artifacts (Binaries/Intermediate/Saved) committed to repo.',
      evidence: artifactDirs[0],
      penalty: 25,
    });
  }
  if (resource.upluginMeta && !resource.upluginMeta.engineVersion && !resource.hasBuildCs) {
    findings.push({
      bucket: 'style',
      severity: 'info',
      rule: 'minimal-plugin-metadata',
      message: 'Missing EngineVersion in .uplugin and no Build.cs module found.',
      penalty: 10,
    });
  }

  if (treePaths.length > 0 && !treePaths.some((p) => TEST_FILE_RE.test(p))) {
    findings.push({
      bucket: 'quality',
      severity: 'info',
      rule: 'no-tests-or-ci',
      message: 'No Tests/ directory or CI workflow detected in repository tree.',
      penalty: 15,
    });
  }

  evaluateRepoHealthFromMeta(
    {
      license: resource.license,
      isArchived: resource.isArchived,
      isFork: resource.isFork,
      lastPushedAt: resource.defaultBranchCommittedAt || resource.lastPushedAt,
      hasRelease: Boolean(resource.latestRelease),
      contributorCount: resource.contributors?.length ?? 0,
      nowMs: extras.nowMs,
    },
    treePaths,
    findings,
    false,
  );

  return {
    scope: 'tree',
    evaluatedAt: new Date().toISOString(),
    buckets: finalizeBuckets(findings),
  };
}
