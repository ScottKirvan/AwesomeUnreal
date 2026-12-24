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
}

export interface CheckoutMeta {
  license?: string | null;
  isArchived?: boolean;
  isFork?: boolean;
  lastPushedAt?: string | null;
  hasRelease?: boolean;
  contributorCount?: number;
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

const BINARY_OR_SCRIPT_RE = /\.(?:dll|exe|so|dylib|lib|a|bat|ps1|sh)$/i;
const BUILD_ARTIFACT_DIR_RE = /(?:^|\/)(?:Binaries|Intermediate|Saved|DerivedDataCache)\//i;
const TEST_FILE_RE = /(?:^|\/)(?:Tests?|\.github\/workflows)\//i;
const CI_WORKFLOW_RE = /^\.github\/workflows\/.+\.ya?ml$/i;
const UE_TEST_FILE_RE = /(?:^|\/)Tests?\//i;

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
    re: /\b(?:Microsoft\.Win32\.Registry|DllImport)\b/,
    rule: 'buildcs-host-tamper',
    label: 'Registry or native DllImport in Build.cs',
    penalty: 25,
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
    re: /\b(?:WinHttp|curl_easy_init|ISocketSubsystem)\b/,
    rule: 'cpp-network',
    label: 'Low-level network or HTTP client calls',
    penalty: 12,
  },
  {
    re: /(?:\.ssh\b|\\AppData\\|\\LocalAppData\\|USERPROFILE)/i,
    rule: 'cpp-host-paths',
    label: 'Probes sensitive user/credential host paths',
    penalty: 25,
  },
];

const TYPO_PROSE_LEAK_RE = /[\u2014\u2013\u2018\u2019\u201c\u201d\u2026]/g;

export function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Smooth red -> amber -> green color for a 0..100 score. */
export function scoreColor(score: number): string {
  const s = clampScore(score);
  const hue = Math.round((s / 100) * 120);
  return `hsl(${hue}, 74%, 45%)`;
}

function finalizeBuckets(
  findings: CodeReviewFinding[],
): CodeReviewScoreBucket[] {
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
  for (const cap of BUILD_CS_CAPABILITIES) {
    if (cap.re.test(content)) {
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

function evaluateRepoHealthFromMeta(meta: CheckoutMeta, treePaths: string[], findings: CodeReviewFinding[]) {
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
      const daysOld = (nowMs - pushedMs) / 86_400_000;
      if (daysOld > 730) {
        findings.push({
          bucket: 'health',
          severity: 'warn',
          rule: 'repo-stale-2y',
          message: 'No commits in over 2 years.',
          penalty: 25,
        });
      } else if (daysOld > 365) {
        findings.push({
          bucket: 'health',
          severity: 'info',
          rule: 'repo-stale-1y',
          message: 'No commits in over 1 year.',
          penalty: 10,
        });
      }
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
  }

  if (meta.hasRelease === false) {
    findings.push({
      bucket: 'health',
      severity: 'info',
      rule: 'no-releases',
      message: 'No tagged GitHub releases published.',
      penalty: 5,
    });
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

  const binaryHits = treePaths.filter((p) => BINARY_OR_SCRIPT_RE.test(p));
  if (binaryHits.length > 0) {
    findings.push({
      bucket: 'safety',
      severity: 'fail',
      rule: 'unexpected-binaries',
      message: `Found ${binaryHits.length} prebuilt binary or shell script file(s).`,
      evidence: binaryHits.slice(0, 4).join(', '),
      penalty: Math.min(45, 20 + binaryHits.length * 5),
    });
  } else {
    findings.push({
      bucket: 'safety',
      severity: 'pass',
      rule: 'unexpected-binaries',
      message: '0 prebuilt binaries or shell scripts found.',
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

  let hasTests = treePaths.some((p) => UE_TEST_FILE_RE.test(p));
  let logTempCount = 0;
  let customLogCategoryCount = 0;
  let tryCatchCount = 0;
  let typoLeakCount = 0;
  let todoCount = 0;
  let rawUObjectPtrCount = 0;
  let engineHeaderIncludeCount = 0;
  let missingPragmaOnceCount = 0;
  let generatedHeaderOrderCount = 0;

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
    }

    if (/\.(?:h|hpp|cpp|inl)$/i.test(normPath)) {
      if (/\bIMPLEMENT_(?:SIMPLE|COMPLEX)_AUTOMATION_TEST\b/.test(content)) {
        hasTests = true;
      }

      for (const cap of CPP_SAFETY_CAPABILITIES) {
        if (cap.re.test(content)) {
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
        if (!/#pragma\s+once/.test(content)) {
          missingPragmaOnceCount += 1;
        }
        const genMatch = content.match(/#include\s+"[^"]+\.generated\.h"/);
        if (genMatch && genMatch.index !== undefined) {
          const afterGen = content.slice(genMatch.index + genMatch[0].length);
          if (/#include\s+/.test(afterGen)) {
            generatedHeaderOrderCount += 1;
          }
        }
        if (/#include\s+"Engine\.h"/.test(content)) {
          engineHeaderIncludeCount += 1;
        }
        const rawPtrHits = content.match(/UPROPERTY\([^)]*\)[\s\S]{0,120}\bU[A-Z][A-Za-z0-9_]*\s*\*/g);
        if (rawPtrHits) {
          rawUObjectPtrCount += rawPtrHits.length;
        }
      }

      logTempCount += (content.match(/\bUE_LOG\s*\(\s*LogTemp\b/g) ?? []).length;
      customLogCategoryCount += (content.match(/\bDEFINE_LOG_CATEGORY(?:_STATIC)?\b/g) ?? []).length;
      tryCatchCount += (content.match(/\btry\s*\{/g) ?? []).length;
      todoCount += (content.match(/\/\/\s*(?:TODO|FIXME|For now, just|Example usage)\b/gi) ?? []).length;

      const commentLines = content
        .split(/\r?\n/)
        .filter((line) => /^\s*(?:\/\/|\/\*|\*)/.test(line));
      for (const line of commentLines) {
        const hits = line.match(TYPO_PROSE_LEAK_RE);
        if (hits) typoLeakCount += hits.length;
      }
    }
  }

  const headerCount = files.filter((f) => /\.h$/i.test(f.path)).length;
  const cppCount = files.filter((f) => /\.(?:h|hpp|cpp|inl)$/i.test(f.path)).length;
  const buildCsCount = files.filter((f) => /\.(?:Build|Target)\.cs$/i.test(f.path)).length;
  const safetyIssuesBefore = findings.filter((f) => f.bucket === 'safety' && f.penalty > 0).length;

  findings.push({
    bucket: 'safety',
    severity: safetyIssuesBefore === 0 ? 'pass' : 'info',
    rule: 'static-capability-scan',
    message: `Scanned ${buildCsCount} Build/Target.cs and ${cppCount} C++ source file(s) for process, network, registry, and dynamic-load capabilities.`,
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

  evaluateRepoHealthFromMeta(meta, treePaths, findings);

  return {
    scope: 'full',
    evaluatedAt: new Date().toISOString(),
    buckets: finalizeBuckets(findings),
  };
}

/**
 * Stage 1 catalog-level scoring from GitHub tree paths, metadata, and reviewSignals.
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
      message: `Found ${binaryHits.length} prebuilt binary or shell script file(s) in repo tree.`,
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
  } else if (treePaths.length === 0 && (resource.contributors?.length ?? 0) <= 1) {
    findings.push({
      bucket: 'quality',
      severity: 'info',
      rule: 'unscanned-source',
      message: 'Static source checkout not yet run (run vet-plugin.ts locally for full C++ scan).',
      penalty: 10,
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
  );

  return {
    scope: 'tree',
    evaluatedAt: new Date().toISOString(),
    buckets: finalizeBuckets(findings),
  };
}
