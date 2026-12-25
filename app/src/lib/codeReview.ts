import type {
  CatalogResource,
  CodeReviewBucketId,
  CodeReviewFinding,
  CodeReviewReport,
  CodeReviewScoreBucket,
  CodeReviewSeverity,
  CodeReviewSlopWarning,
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
  aiAttributionCount?: number;
  aiAttributionSample?: string;
}

export interface ExternalToolResults {
  gitleaksFindings?: number;
  gitleaksDetails?: string[];
  osvVulns?: number;
  osvDetails?: string[];
  clangFormatIssues?: number;
  clangFormatDetails?: string[];
  cppcheckIssues?: number;
  cppcheckDetails?: string[];
  lizardComplexFns?: number;
  lizardDetails?: string[];
  jscpdDupPercent?: number;
  jscpdDetails?: string[];
  scorecardScore?: number;
}

export interface CheckoutMeta {
  license?: string | null;
  isArchived?: boolean;
  isFork?: boolean;
  repoCreatedAt?: string | null;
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

const OPAQUE_BINARY_RE = /\.(?:dll|exe|so|dylib|lib|a)$/i;
const HELPER_SCRIPT_RE = /\.(?:bat|ps1|sh|py)$/i;
const BINARY_OR_SCRIPT_RE = /\.(?:dll|exe|so|dylib|lib|a|bat|ps1|sh|py)$/i;
const THIRD_PARTY_PATH_RE = /(?:^|\/)ThirdParty\//i;
const GITHUB_DIR_RE = /(?:^|\/)\.github\//i;
const BUILD_ARTIFACT_DIR_RE = /(?:^|\/)(?:Binaries|Intermediate|Saved|DerivedDataCache)\//i;
const TEST_FILE_RE = /(?:^|\/)(?:Tests?|\.github\/workflows)\//i;
const CI_WORKFLOW_RE = /^\.github\/workflows\/.+\.ya?ml$/i;
const UE_TEST_FILE_RE = /(?:^|\/)Tests?\//i;

const ALLAR_PREFIX_RE =
  /^(?:T|M|MI|MF|MPC|PM|SM|SK|SKEL|PHYS|BP|WBP|ABP|BPI|BI|E|F|S|A|AC|SC|GM|GS|PS|PC|HUD|DT|DA|CT|NS|NP|CS|MT|SND|SCW|LS|L|UMG)_/;

const BUILD_CS_CAPABILITIES: Array<{
  re: RegExp;
  rule: string;
  label: string;
  penalty: number;
  severity?: CodeReviewSeverity;
}> = [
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
    re: /\b(?:Microsoft\.Win32\.Registry|DllImport|Assembly\.Load)\b/,
    rule: 'buildcs-host-tamper',
    label: 'Registry, DllImport, or Assembly.Load in Build.cs',
    penalty: 25,
  },
  {
    re: /\bEnvironment\.GetEnvironmentVariable\b/,
    rule: 'buildcs-env-var',
    label: 'Reads environment variable(s) in Build.cs',
    penalty: 0,
    severity: 'info',
  },
  {
    re: /\b(?:File\.(?:WriteAllText|WriteAllBytes|AppendAllText|Copy|Move|Delete)|Directory\.(?:CreateDirectory|Delete)|StreamWriter)\b/,
    rule: 'buildcs-file-write',
    label: 'File or directory write/delete operations in Build.cs',
    penalty: 20,
  },
];

const CPP_SAFETY_CAPABILITIES: Array<{
  re: RegExp;
  rule: string;
  label: string;
  penalty: number;
  severity?: CodeReviewSeverity;
}> = [
  {
    re: /\b(?:(?:FPlatformProcess::CreateProc|FPlatformProcess::ExecProcess|(?:ShellExecute(?:Ex)?|CreateProcess)[AW]?)\b|(?:_?popen|system)\s*\()/,
    rule: 'cpp-process-exec',
    label: 'Process or shell execution in C++',
    penalty: 30,
  },
  {
    re: /\b(?:LoadLibrary(?:Ex)?[AW]?|GetProcAddress|dlopen|dlsym)\b/,
    rule: 'cpp-dynamic-load',
    label: 'Dynamic library loading (LoadLibrary/dlopen)',
    penalty: 20,
  },
  {
    re: /\b(?:(?:FHttpModule|WinHttp[A-Za-z]*|curl_easy_init|ISocketSubsystem)\b|(?:connect|socket)\s*\()/,
    rule: 'cpp-network',
    label: 'Network, HTTP, or raw socket calls in C++',
    penalty: 12,
  },
  {
    re: /(?:\.ssh\b|\\AppData\\|\\LocalAppData\\|USERPROFILE)/i,
    rule: 'cpp-host-paths',
    label: 'Probes sensitive host paths (.ssh/AppData/USERPROFILE)',
    penalty: 25,
  },
  {
    re: /\bFPlatformMisc::GetEnvironmentVariable\b/,
    rule: 'cpp-env-var',
    label: 'Reads environment variable(s) in C++',
    penalty: 0,
    severity: 'info',
  },
  {
    re: /(?:[A-Za-z0-9+/]{120,}={0,2}|(?:0x[0-9a-fA-F]{2}\s*,\s*){32,})/,
    rule: 'cpp-evasion-blob',
    label: 'Long encoded base64 or hex byte array detected',
    penalty: 20,
  },
];

const NON_RUNTIME_CPP_RE = /(?:^|\/)(?:Tests?|Docs?)\//i;

const TYPO_PROSE_LEAK_RE = /[\u2014\u2013\u2018\u2019\u201c\u201d\u2026]/g;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u;
const STEP_NARRATION_RE = /\/\/\s*(?:Step\s*\d+[:.]|First,|Next,|Finally,)/i;
const MARKDOWN_IN_COMMENT_RE = /`[A-Za-z_][A-Za-z0-9_]*`/;

/**
 * Strips C/C++/C# comments so code-structure and capability rules don't false-positive on docs.
 * Preserves newlines so line-based checks stay aligned.
 */
function stripComments(source: string): string {
  let out = '';
  let pos = 0;
  for (const span of findCommentSpans(source)) {
    out += source.slice(pos, span.start);
    const text = source.slice(span.start, span.end);
    out += span.block ? text.replace(/[^\n]/g, ' ') : '';
    pos = span.end;
  }
  return out + source.slice(pos);
}

/** Extracts comment text (full-line and trailing inline `//` comments) for prose/TODO checks. */
function extractComments(source: string): string[] {
  const spans = findCommentSpans(source);
  const comments: string[] = [];
  let spanIndex = 0;
  let lineStart = 0;
  for (const rawLine of source.split('\n')) {
    const lineEnd = lineStart + rawLine.length;
    const line = rawLine.replace(/\r$/, '');
    while (spanIndex < spans.length && spans[spanIndex].end <= lineStart) spanIndex += 1;
    const span = spans[spanIndex];
    if (span && span.start < lineStart) {
      comments.push(line);
    } else if (span && span.start < lineEnd) {
      comments.push(line.slice(span.start - lineStart));
    }
    lineStart = lineEnd + 1;
  }
  return comments;
}

interface CommentSpan {
  start: number;
  end: number;
  block: boolean;
}

/** Skips string and char literals so a `//` or `/*` inside one never opens a comment. */
function findCommentSpans(source: string): CommentSpan[] {
  const spans: CommentSpan[] = [];
  const n = source.length;
  let i = 0;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const nl = source.indexOf('\n', i);
      const end = nl === -1 ? n : nl;
      spans.push({ start: i, end, block: false });
      i = end;
    } else if (c === '/' && next === '*') {
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? n : close + 2;
      spans.push({ start: i, end, block: true });
      i = end;
    } else if (c === '"') {
      i = skipStringLiteral(source, i);
    } else if (c === "'" && !isDigitSeparator(source, i)) {
      i = skipQuoted(source, i, "'");
    } else {
      i += 1;
    }
  }
  return spans;
}

function skipStringLiteral(source: string, quote: number): number {
  if (/@\$?$/.test(source.slice(Math.max(0, quote - 2), quote))) {
    return skipVerbatim(source, quote);
  }
  if (/(?:^|[^A-Za-z0-9_])(?:u8|[uUL])?R$/.test(source.slice(Math.max(0, quote - 4), quote))) {
    const open = source.indexOf('(', quote);
    if (open !== -1 && open - quote <= 17) {
      const terminator = `)${source.slice(quote + 1, open)}"`;
      const close = source.indexOf(terminator, open);
      return close === -1 ? source.length : close + terminator.length;
    }
  }
  return skipQuoted(source, quote, '"');
}

/** C# verbatim strings: no backslash escapes, `""` is a literal quote, and they may span lines. */
function skipVerbatim(source: string, quote: number): number {
  let i = quote + 1;
  while (i < source.length) {
    if (source[i] === '"') {
      if (source[i + 1] === '"') {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return i;
}

function skipQuoted(source: string, quote: number, delimiter: string): number {
  let i = quote + 1;
  while (i < source.length) {
    const c = source[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === delimiter) return i + 1;
    if (c === '\n') return i;
    i += 1;
  }
  return i;
}

/** C++14 digit separators (`1'000'000`) are not char literals. */
function isDigitSeparator(source: string, quote: number): boolean {
  let start = quote;
  while (start > 0 && /[A-Za-z0-9_.]/.test(source[start - 1])) start -= 1;
  return start < quote && /[0-9]/.test(source[start]);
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

/** Formats review timestamp, optional branch, and optional short commit SHA. */
export function formatCodeReviewMeta(
  codeReview: Pick<CodeReviewReport, 'evaluatedAt' | 'branch'>,
  commitSha?: string | null,
): string {
  const parts: string[] = [];
  const d = new Date(codeReview.evaluatedAt);
  if (Number.isFinite(d.getTime())) {
    const iso = d.toISOString();
    parts.push(`${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`);
  }
  const branch = codeReview.branch?.trim();
  const shortSha = commitSha?.trim().slice(0, 10);
  const refPart = [branch, shortSha ? `(${shortSha})` : ''].filter(Boolean).join(' ');
  if (refPart) parts.push(refPart);
  return parts.join(', ');
}

/** Smooth red -> amber -> green color for a 0..100 score. */
export function scoreColor(score: number): string {
  const s = clampScore(score);
  const hue = Math.round((s / 100) * 120);
  return `hsl(${hue}, 74%, 45%)`;
}

function findLineMatch(source: string, re: RegExp): string | undefined {
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(re);
    if (m) {
      const snippet = lines[i].trim().slice(0, 90);
      return `L${i + 1}: ${snippet}`;
    }
  }
  return undefined;
}

function computeOverallScore(buckets: CodeReviewScoreBucket[]): number {
  if (buckets.length === 0) return 0;
  return clampScore(buckets.reduce((sum, b) => sum + b.score, 0) / buckets.length);
}

function finalizeBuckets(findings: CodeReviewFinding[]): CodeReviewScoreBucket[] {
  const order: CodeReviewBucketId[] = ['safety', 'quality', 'style', 'health'];
  return order.map((id) => {
    const bucketFindings = findings.filter((f) => f.bucket === id);
    const hasPointItems = bucketFindings.some((f) => (f.maxPoints ?? 0) > 0);
    let score: number;
    if (hasPointItems) {
      const totalEarned = bucketFindings.reduce((sum, f) => sum + (f.earnedPoints ?? 0), 0);
      const totalMax = bucketFindings.reduce((sum, f) => sum + (f.maxPoints ?? 0), 0);
      score = totalMax > 0 ? clampScore((totalEarned / totalMax) * 100) : 100;
    } else {
      const totalPenalty = bucketFindings.reduce((sum, f) => sum + f.penalty, 0);
      score = clampScore(100 - totalPenalty);
    }
    if (bucketFindings.length === 0) {
      bucketFindings.push({
        bucket: id,
        severity: 'pass',
        rule: `${id}-clean`,
        message: `No ${BUCKET_LABELS[id].toLowerCase()} issues flagged.`,
        penalty: 0,
        earnedPoints: 100,
        maxPoints: 100,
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

function addCheck(
  findings: CodeReviewFinding[],
  bucket: CodeReviewBucketId,
  severity: CodeReviewFinding['severity'],
  rule: string,
  message: string,
  earnedPoints: number,
  maxPoints: number,
  evidence?: string,
) {
  findings.push({
    bucket,
    severity,
    rule,
    message,
    ...(evidence ? { evidence } : {}),
    penalty: Math.max(0, maxPoints - earnedPoints),
    earnedPoints,
    maxPoints,
  });
}

function scanBuildCsContent(content: string, filePath: string, findings: CodeReviewFinding[]) {
  const codeOnly = stripComments(content);
  for (const cap of BUILD_CS_CAPABILITIES) {
    if (cap.re.test(codeOnly)) {
      const hit = findLineMatch(codeOnly, cap.re);
      addCheck(
        findings,
        'safety',
        cap.severity ?? 'fail',
        cap.rule,
        cap.label,
        0,
        cap.penalty,
        hit ? `${filePath}:${hit}` : filePath,
      );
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
    addCheck(findings, 'health', 'warn', 'repo-metadata-missing', 'GitHub repository metadata (license, push date, archived, releases) not supplied.', 0, 20);
  } else {
    if (!meta.license) {
      addCheck(findings, 'health', 'warn', 'license-missing', 'No OSS license detected.', 0, 25);
    } else if (meta.license === 'NOASSERTION') {
      addCheck(findings, 'health', 'warn', 'license-custom', 'Custom / non-OSI license (NOASSERTION).', 10, 25);
    } else {
      addCheck(findings, 'health', 'pass', 'license-clear', `License: ${meta.license}.`, 25, 25);
    }

    if (meta.isArchived) {
      addCheck(findings, 'health', 'fail', 'repo-archived', 'Repository is archived upstream.', 0, 40);
    }

    if (meta.isFork) {
      addCheck(findings, 'health', 'info', 'repo-fork', 'Repository is a GitHub fork — verify against upstream fork rules.', 0, 10);
    }

    if (meta.lastPushedAt) {
      const pushedMs = Date.parse(meta.lastPushedAt);
      const nowMs = meta.nowMs ?? Date.now();
      if (Number.isFinite(pushedMs)) {
        const daysOld = Math.round((nowMs - pushedMs) / 86_400_000);
        if (daysOld > 730) {
          addCheck(findings, 'health', 'warn', 'repo-stale-2y', `No commits in ${daysOld} days (> 2 years).`, 0, 25);
        } else if (daysOld > 365) {
          addCheck(findings, 'health', 'info', 'repo-stale-1y', `No commits in ${daysOld} days (> 1 year).`, 15, 25);
        } else {
          addCheck(findings, 'health', 'pass', 'repo-active', `Last commit ${daysOld} day(s) ago.`, 25, 25);
        }
      }
    }

    if (meta.hasRelease === false) {
      addCheck(findings, 'health', 'info', 'no-releases', 'No tagged GitHub releases published.', 0, 5);
    } else if (meta.hasRelease === true) {
      addCheck(findings, 'health', 'pass', 'has-releases', 'Tagged GitHub releases published.', 5, 5);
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

const AI_SLOP_TELL_RULES = new Set([
  'cpp-try-catch',
  'logtemp-spam',
  'defensive-theater',
  'tick-allocations',
  'placeholder-todos',
  'generated-header-order',
  'jscpd-duplication',
  'no-automation-tests',
]);

const UE_HALLUCINATION_TELL_RULES = new Set([
  'cpp-try-catch',
  'generated-header-order',
]);

const AI_AGENT_INDICATOR_RULES = new Set([
  'ai-attribution',
  'comment-prose-leak',
  'step-narration-comments',
  'comment-markdown-emoji',
]);

const AI_AGENT_CONFIG_PATH_RE =
  /(?:^|\/)(?:\.cursorrules|\.windsurfrules|\.aider(?:\.conf\.yml)?|CLAUDE\.md|AGENTS\.md|\.github\/copilot-instructions\.md)$/i;

export const AI_ATTRIBUTION_RE =
  /\b(?:generated\s+(?:by|with)\s+(?:claude(?:\s+code)?|chatgpt|gpt-?\d\S*|copilot|cursor|gemini|openai|anthropic|windsurf|aider|codex|devin|antigravity)|co-authored-by:\s*[^\n]*(?:claude|copilot|cursor|codex|gemini|openai|anthropic|aider|devin)|built\s+with\s+(?:cursor|claude\s+code|windsurf))\b/i;

function isMatureRepo(meta: CheckoutMeta): boolean {
  if (!meta.repoCreatedAt) return false;
  const createdMs = Date.parse(meta.repoCreatedAt);
  const endMs = meta.lastPushedAt ? Date.parse(meta.lastPushedAt) : (meta.nowMs ?? Date.now());
  if (!Number.isFinite(createdMs) || !Number.isFinite(endMs)) return false;
  const repoAgeDays = (endMs - createdMs) / 86_400_000;
  if (repoAgeDays < 90) return false;

  const hasMultiContributor = (meta.gitHistory?.busFactor ?? 0) >= 2;
  const hasReleases = Boolean(meta.hasRelease);
  const hasIncrementalHistory =
    typeof meta.gitHistory?.top3CommitShare === 'number' && meta.gitHistory.top3CommitShare < 0.5;

  return hasMultiContributor || hasReleases || hasIncrementalHistory;
}

/**
 * Flags unfinished/sloppy AI prototypes only when multiple UE hallucination or
 * prototype tells co-occur on a non-mature repo with either low Code Quality
 * or AI + big-bang commit signals.
 */
export function detectAiSlopWarning(
  buckets: CodeReviewScoreBucket[],
  meta: CheckoutMeta = {},
): CodeReviewSlopWarning | undefined {
  if (isMatureRepo(meta)) return undefined;

  const nonPassRules = new Set<string>();
  for (const b of buckets) {
    for (const f of b.findings) {
      if (f.severity !== 'pass') nonPassRules.add(f.rule);
    }
  }

  const slopTells = [...AI_SLOP_TELL_RULES].filter((r) => nonPassRules.has(r));
  if (slopTells.length < 2) return undefined;

  const qualityScore = buckets.find((b) => b.id === 'quality')?.score ?? 100;
  const aiIndicators = [...AI_AGENT_INDICATOR_RULES].filter((r) => nonPassRules.has(r));
  const hasBigBang = nonPassRules.has('git-big-bang-commits');
  const hasHallucinationTell = slopTells.some((r) => UE_HALLUCINATION_TELL_RULES.has(r));

  const lowQuality = qualityScore < 50 && hasHallucinationTell;
  const aiPlusBigBang = aiIndicators.length >= 2 && hasBigBang && qualityScore < 50;
  if (!lowQuality && !aiPlusBigBang) return undefined;

  const triggers = [...slopTells, ...aiIndicators];
  if (hasBigBang) triggers.push('git-big-bang-commits');

  const reasons: string[] = [];
  if (lowQuality) reasons.push(`Code Quality ${qualityScore}/100`);
  if (aiPlusBigBang) reasons.push('AI coding agent comment indicators + big-bang commit shape');

  return {
    detected: true,
    label: 'Suspected AI Slop / Unfinished Prototype',
    summary: `Detected ${slopTells.length} Unreal prototype/hallucination tells (${slopTells.join(', ')}) alongside ${reasons.join(' and ')}.`,
    triggers,
  };
}

/**
 * Full static vetting scan over a local/checked-out plugin directory (no UBT/Editor).
 */
export function scorePluginCheckout(
  files: CheckoutFile[],
  meta: CheckoutMeta = {},
): CodeReviewReport {
  const findings: CodeReviewFinding[] = [];
  const allTreePaths = files.map((f) => f.path.replace(/\\/g, '/'));

  // Scope file-level checks to the shallowest .uplugin directory when present.
  const upluginPaths = allTreePaths
    .filter((p) => /\.uplugin$/i.test(p))
    .sort((a, b) => a.split('/').length - b.split('/').length);
  const primaryUplugin = upluginPaths[0] ?? null;
  const isUnrealRepo = Boolean(primaryUplugin);
  const pluginRoot =
    primaryUplugin && primaryUplugin.includes('/')
      ? `${primaryUplugin.slice(0, primaryUplugin.lastIndexOf('/'))}/`
      : '';

  const scopedFiles = pluginRoot
    ? files.filter((f) => f.path.replace(/\\/g, '/').startsWith(pluginRoot))
    : files;
  const treePaths = scopedFiles.map((f) => f.path.replace(/\\/g, '/'));

  if (pluginRoot) {
    addCheck(findings, 'safety', 'info', 'plugin-root-scope', `Scoped static review to ${pluginRoot}`, 0, 0);
  }

  const escapingSymlinks = files.filter(
    (f) => f.symlinkTarget && (f.symlinkTarget.startsWith('/') || f.symlinkTarget.includes('..')),
  );
  if (escapingSymlinks.length > 0) {
    addCheck(
      findings,
      'safety',
      'fail',
      'symlink-escape',
      `Found ${escapingSymlinks.length} symlink(s) escaping plugin directory.`,
      0,
      35,
      escapingSymlinks[0].path,
    );
  } else {
    addCheck(findings, 'safety', 'pass', 'symlink-escape', '0 escaping symlinks detected.', 35, 35);
  }

  const binaryHits = treePaths.filter((p) => OPAQUE_BINARY_RE.test(p));
  const nonThirdPartyBinaries = binaryHits.filter((p) => !THIRD_PARTY_PATH_RE.test(p));
  const thirdPartyBinaries = binaryHits.filter((p) => THIRD_PARTY_PATH_RE.test(p));

  if (nonThirdPartyBinaries.length > 0) {
    addCheck(
      findings,
      'safety',
      'fail',
      'unexpected-binaries',
      `Found ${nonThirdPartyBinaries.length} prebuilt binary file(s) outside ThirdParty/.`,
      0,
      30,
      nonThirdPartyBinaries.slice(0, 4).join(', '),
    );
  } else if (thirdPartyBinaries.length > 0) {
    addCheck(
      findings,
      'safety',
      'warn',
      'thirdparty-binaries',
      `Found ${thirdPartyBinaries.length} binary file(s) inside ThirdParty/.`,
      20,
      30,
      thirdPartyBinaries.slice(0, 4).join(', '),
    );
  } else {
    addCheck(
      findings,
      'safety',
      'pass',
      'unexpected-binaries',
      '0 prebuilt binaries found.',
      30,
      30,
    );
  }

  const helperScripts = treePaths.filter(
    (p) => HELPER_SCRIPT_RE.test(p) && !THIRD_PARTY_PATH_RE.test(p) && !GITHUB_DIR_RE.test(p),
  );
  if (helperScripts.length > 0) {
    addCheck(
      findings,
      'safety',
      'warn',
      'helper-scripts-present',
      `Found ${helperScripts.length} helper script(s) outside .github/ — move CI/packaging scripts into .github/scripts/ so they are excluded from plugin packaging and copies.`,
      0,
      10,
      helperScripts.slice(0, 4).join(', '),
    );
  }

  const hasGitmodules = allTreePaths.some((p) => /(?:^|\/)\.gitmodules$/i.test(p));
  if (hasGitmodules) {
    addCheck(
      findings,
      'safety',
      'warn',
      'gitmodules-present',
      'Contains .gitmodules external submodule references.',
      0,
      10,
    );
  } else {
    addCheck(
      findings,
      'safety',
      'pass',
      'gitmodules-present',
      'No .gitmodules external submodules.',
      10,
      10,
    );
  }

  const artifactDirs = treePaths.filter((p) => BUILD_ARTIFACT_DIR_RE.test(p));
  if (isUnrealRepo) {
    if (artifactDirs.length > 0) {
      addCheck(
        findings,
        'style',
        'warn',
        'committed-build-artifacts',
        'Build artifacts (Binaries/Intermediate/Saved) committed to repo.',
        0,
        25,
        artifactDirs[0],
      );
    } else {
      addCheck(
        findings,
        'style',
        'pass',
        'committed-build-artifacts',
        'No Binaries/Intermediate/Saved artifacts committed.',
        25,
        25,
      );
    }
  }

  const uassetFiles = treePaths.filter((p) => /(?:^|\/)Content\/.+\.uasset$/i.test(p));
  if (uassetFiles.length > 0) {
    const badAssets = uassetFiles.filter((p) => !ALLAR_PREFIX_RE.test(p.split('/').pop() ?? ''));
    if (badAssets.length > 0) {
      const lost = Math.min(15, Math.ceil((badAssets.length / uassetFiles.length) * 15));
      addCheck(
        findings,
        'style',
        'info',
        'uasset-naming',
        `${badAssets.length} of ${uassetFiles.length} .uasset file(s) lack standard Allar prefixes (T_, M_, SM_, BP_).`,
        15 - lost,
        15,
        badAssets[0],
      );
    } else {
      addCheck(
        findings,
        'style',
        'pass',
        'uasset-naming',
        `All ${uassetFiles.length} .uasset filename(s) follow prefix conventions.`,
        15,
        15,
      );
    }
  }

  const aiAttributionHits = allTreePaths.filter((p) => AI_AGENT_CONFIG_PATH_RE.test(p));
  let hasTests = treePaths.some((p) => UE_TEST_FILE_RE.test(p));
  let logTempCount = 0;
  let customLogCategoryCount = 0;
  let tryCatchCount = 0;
  let typoLeakCount = 0;
  let todoCount = 0;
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
  const monolithicFiles: Array<{ path: string; lines: number }> = [];
  const cppCapHits = new Map<string, { cap: (typeof CPP_SAFETY_CAPABILITIES)[number]; hits: string[] }>();

  for (const file of scopedFiles) {
    const normPath = file.path.replace(/\\/g, '/');
    const content = file.content ?? '';
    if (!content) continue;

    if (/\.uplugin$/i.test(normPath)) {
      try {
        const parsed = JSON.parse(content) as Record<string, unknown>;
        if (parsed.PreBuildSteps || parsed.PostBuildSteps) {
          addCheck(
            findings,
            'safety',
            'fail',
            'uplugin-build-steps',
            '.uplugin defines PreBuildSteps or PostBuildSteps shell hooks.',
            0,
            40,
            normPath,
          );
        } else {
          addCheck(
            findings,
            'safety',
            'pass',
            'uplugin-build-steps',
            '.uplugin has no PreBuildSteps/PostBuildSteps hooks.',
            40,
            40,
          );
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

    if (AI_ATTRIBUTION_RE.test(content)) {
      const hit = findLineMatch(content, AI_ATTRIBUTION_RE);
      aiAttributionHits.push(hit ? `${normPath}:${hit}` : normPath);
    }

    if (/\.(?:h|hpp|cpp|inl)$/i.test(normPath)) {
      const lineCount = content.split(/\r?\n/).length;
      if (lineCount > 1500) {
        monolithicFiles.push({ path: normPath, lines: lineCount });
      }
      const codeOnly = stripComments(content);
      const commentLines = extractComments(content);

      if (/\bIMPLEMENT_(?:SIMPLE|COMPLEX)_AUTOMATION_TEST\b/.test(codeOnly)) {
        hasTests = true;
      }

      if (!NON_RUNTIME_CPP_RE.test(normPath)) {
        for (const cap of CPP_SAFETY_CAPABILITIES) {
          if (cap.re.test(codeOnly)) {
            const hit = findLineMatch(codeOnly, cap.re);
            const loc = hit ? `${normPath}:${hit}` : normPath;
            const entry = cppCapHits.get(cap.rule);
            if (entry) {
              entry.hits.push(loc);
            } else {
              cppCapHits.set(cap.rule, { cap, hits: [loc] });
            }
          }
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

      for (const cLine of commentLines) {
        if (/\b(?:TODO|FIXME|For now, just|Example usage)\b/i.test(cLine)) {
          todoCount += 1;
        }
        if (STEP_NARRATION_RE.test(cLine)) {
          stepNarrationCount += 1;
        }
        if (EMOJI_RE.test(cLine) || MARKDOWN_IN_COMMENT_RE.test(cLine)) {
          markdownOrEmojiCount += 1;
        }
        const hits = cLine.match(TYPO_PROSE_LEAK_RE);
        if (hits) typoLeakCount += hits.length;
      }
    }
  }

  for (const { cap, hits } of cppCapHits.values()) {
    addCheck(
      findings,
      'safety',
      cap.severity ?? 'warn',
      cap.rule,
      cap.label,
      0,
      cap.penalty,
      hits.slice(0, 3).join(', '),
    );
  }

  const headerCount = scopedFiles.filter((f) => /\.h$/i.test(f.path)).length;
  const cppCount = scopedFiles.filter((f) => /\.(?:h|hpp|cpp|inl)$/i.test(f.path)).length;
  const buildCsCount = scopedFiles.filter((f) => /\.(?:Build|Target)\.cs$/i.test(f.path)).length;
  const safetyIssues = findings.filter((f) => f.bucket === 'safety' && f.penalty > 0).length;

  findings.push({
    bucket: 'safety',
    severity: safetyIssues === 0 ? 'pass' : 'info',
    rule: 'static-capability-scan',
    message: `Scanned ${buildCsCount} Build/Target.cs and ${cppCount} C++ source file(s) for process, network, file-write, registry, evasion, and dynamic-load capabilities.`,
    penalty: 0,
  });

  if (isUnrealRepo) {
    if (missingPragmaOnceCount > 0) {
      addCheck(findings, 'style', 'warn', 'missing-pragma-once', `${missingPragmaOnceCount} of ${headerCount} header(s) missing #pragma once.`, Math.max(0, 20 - missingPragmaOnceCount * 5), 20);
    } else {
      addCheck(findings, 'style', 'pass', 'missing-pragma-once', `All ${headerCount} header(s) include #pragma once.`, 20, 20);
    }
    if (generatedHeaderOrderCount > 0) {
      addCheck(findings, 'style', 'warn', 'generated-header-order', `${generatedHeaderOrderCount} header(s) include headers after *.generated.h.`, Math.max(0, 25 - generatedHeaderOrderCount * 10), 25);
    } else {
      addCheck(findings, 'style', 'pass', 'generated-header-order', '*.generated.h include ordering clean.', 25, 25);
    }
    if (engineHeaderIncludeCount > 0) {
      addCheck(findings, 'style', 'info', 'engine-h-include', `${engineHeaderIncludeCount} header(s) include monolithic Engine.h.`, Math.max(0, 15 - engineHeaderIncludeCount * 5), 15);
    } else {
      addCheck(findings, 'style', 'pass', 'engine-h-include', 'No monolithic Engine.h header includes.', 15, 15);
    }
    if (rawUObjectPtrCount > 0) {
      addCheck(findings, 'style', 'info', 'raw-uobject-ptr', `${rawUObjectPtrCount} raw UObject* UPROPERTY field(s) instead of TObjectPtr<>.`, Math.max(0, 20 - rawUObjectPtrCount * 3), 20);
    } else {
      addCheck(findings, 'style', 'pass', 'raw-uobject-ptr', 'No raw UObject* UPROPERTY drift detected.', 20, 20);
    }
    if (badBoolNameCount > 0) {
      addCheck(findings, 'style', 'info', 'epic-bool-prefix', `${badBoolNameCount} UPROPERTY bool field(s) missing 'b' prefix.`, Math.max(0, 10 - badBoolNameCount * 2), 10);
    }
    if (rawPrimitiveCount > 0) {
      addCheck(findings, 'style', 'info', 'non-portable-primitives', `${rawPrimitiveCount} non-UE primitive type(s) (unsigned int/long) instead of uint32/int64.`, Math.max(0, 10 - rawPrimitiveCount * 2), 10);
    }
    if (missingPchUsageCount > 0) {
      addCheck(findings, 'style', 'info', 'missing-pch-usage', `${missingPchUsageCount} Build.cs file(s) omit explicit PCHUsage.`, 0, 5);
    }
    if (precompiledWithoutSourceCount > 0) {
      addCheck(findings, 'style', 'warn', 'precompiled-flag', `${precompiledWithoutSourceCount} Build.cs file(s) set bUsePrecompiled = true.`, 0, 10);
    }
  } else {
    addCheck(findings, 'style', 'info', 'non-unreal-repo', 'No .uplugin or .uproject manifest found — Unreal-specific style checks skipped.', 0, 0);
  }

  if (monolithicFiles.length > 0) {
    const worst = [...monolithicFiles].sort((a, b) => b.lines - a.lines)[0];
    addCheck(
      findings,
      'quality',
      'warn',
      'monolithic-source-file',
      `Found ${monolithicFiles.length} monolithic C++ source file(s) exceeding 1,500 lines.`,
      0,
      20,
      `${worst.path} (${worst.lines.toLocaleString()} lines)`,
    );
  } else if (cppCount > 0) {
    addCheck(findings, 'quality', 'pass', 'monolithic-source-file', 'All C++ source files are <= 1,500 lines.', 20, 20);
  }

  if (tryCatchCount > 0) {
    addCheck(findings, 'quality', 'fail', 'cpp-try-catch', `Found ${tryCatchCount} C++ try/catch block(s) (exceptions are disabled by default in UE).`, Math.max(0, 30 - tryCatchCount * 15), 30);
  } else {
    addCheck(findings, 'quality', 'pass', 'cpp-try-catch', '0 C++ try/catch blocks found.', 30, 30);
  }
  if (logTempCount >= 3 && customLogCategoryCount === 0) {
    addCheck(findings, 'quality', 'warn', 'logtemp-spam', `Uses LogTemp ${logTempCount} times without a dedicated DEFINE_LOG_CATEGORY.`, 0, 20);
  } else {
    addCheck(findings, 'quality', 'pass', 'logtemp-spam', `Logging hygiene clean (${logTempCount} LogTemp, ${customLogCategoryCount} custom log categories).`, 20, 20);
  }
  if (meta.gitHistory?.aiAttributionCount && meta.gitHistory.aiAttributionCount > 0) {
    aiAttributionHits.push(
      meta.gitHistory.aiAttributionSample
        ? `git commits (${meta.gitHistory.aiAttributionCount}): ${meta.gitHistory.aiAttributionSample}`
        : `git commits (${meta.gitHistory.aiAttributionCount})`,
    );
  }
  if (aiAttributionHits.length > 0) {
    addCheck(
      findings,
      'quality',
      'info',
      'ai-attribution',
      `AI coding agent indicator: explicit AI attribution or agent config detected (${aiAttributionHits.length} source(s)).`,
      0,
      0,
      aiAttributionHits.slice(0, 4).join(', '),
    );
  }
  if (typoLeakCount >= 3) {
    addCheck(
      findings,
      'quality',
      'info',
      'comment-prose-leak',
      `AI coding agent indicator: ${typoLeakCount} non-ASCII typographic punctuation marks in comments.`,
      0,
      0,
    );
  }
  if (stepNarrationCount >= 2) {
    addCheck(
      findings,
      'quality',
      'info',
      'step-narration-comments',
      `AI coding agent indicator: ${stepNarrationCount} step-narration comments.`,
      0,
      0,
    );
  }
  if (markdownOrEmojiCount >= 3) {
    addCheck(
      findings,
      'quality',
      'info',
      'comment-markdown-emoji',
      `AI coding agent indicator: ${markdownOrEmojiCount} comments with Markdown or emoji formatting.`,
      0,
      0,
    );
  }
  if (defensiveTheaterCount > 0) {
    addCheck(findings, 'quality', 'warn', 'defensive-theater', `Found ${defensiveTheaterCount} if(this) or empty else{} block(s).`, Math.max(0, 15 - defensiveTheaterCount * 5), 15);
  }
  if (tickAllocCount > 0) {
    addCheck(findings, 'quality', 'warn', 'tick-allocations', `Found ${tickAllocCount} Tick() method(s) allocating/spawning objects.`, 0, 15);
  }
  if (todoCount >= 4) {
    addCheck(findings, 'quality', 'info', 'placeholder-todos', `Found ${todoCount} placeholder TODO/FIXME comments.`, Math.max(0, 10 - todoCount), 10);
  } else {
    addCheck(findings, 'quality', 'pass', 'placeholder-todos', `Placeholder comment count acceptable (${todoCount} TODO/FIXME).`, 10, 10);
  }
  if (cppCount > 0) {
    if (hasTests) {
      addCheck(findings, 'quality', 'pass', 'automation-tests', 'UE Automation tests or Tests/ directory present.', 15, 15);
    } else {
      addCheck(findings, 'quality', 'info', 'no-automation-tests', 'No UE Automation tests or Tests/ directory detected.', 5, 15);
    }
  }

  if (meta.gitHistory) {
    const gh = meta.gitHistory;
    if (gh.totalCommits > 0 && gh.top3CommitShare >= 0.85) {
      addCheck(findings, 'quality', 'warn', 'git-big-bang-commits', `${Math.round(gh.top3CommitShare * 100)}% of lines were committed in top 3 commits.`, 0, 15);
    } else if (gh.totalCommits > 0) {
      addCheck(findings, 'quality', 'pass', 'git-incremental-history', `${gh.totalCommits} commits in git history.`, 15, 15);
    }
    if (gh.churnRatio > 0.6 && gh.totalCommits >= 5) {
      addCheck(findings, 'quality', 'info', 'git-high-churn', `High git line churn ratio (${gh.churnRatio.toFixed(2)} deleted/added).`, 0, 10);
    }
    if (gh.busFactor > 0) {
      addCheck(findings, 'health', gh.busFactor === 1 ? 'info' : 'pass', 'git-bus-factor', `Bus factor: ${gh.busFactor} contributor(s) account for 50%+ of commits.`, gh.busFactor === 1 ? 5 : 10, 10);
    }
  }

  const tools = meta.externalTools;
  if (tools) {
    if (typeof tools.gitleaksFindings === 'number') {
      const glEv = tools.gitleaksDetails?.length ? tools.gitleaksDetails.join(', ') : undefined;
      if (tools.gitleaksFindings > 0) {
        addCheck(findings, 'safety', 'fail', 'gitleaks-secrets', `Gitleaks detected ${tools.gitleaksFindings} secret/webhook leak(s).`, 0, 35, glEv);
      } else {
        addCheck(findings, 'safety', 'pass', 'gitleaks-secrets', 'Gitleaks: 0 secrets or webhooks detected.', 35, 35);
      }
    }
    if (typeof tools.osvVulns === 'number') {
      const osvEv = tools.osvDetails?.length ? tools.osvDetails.join(', ') : undefined;
      if (tools.osvVulns > 0) {
        addCheck(
          findings,
          'safety',
          'warn',
          'osv-vulnerabilities',
          `OSV-Scanner found ${tools.osvVulns} dependency vulnerability(ies).`,
          0,
          30,
          osvEv,
        );
      } else {
        addCheck(
          findings,
          'safety',
          'pass',
          'osv-vulnerabilities',
          'OSV-Scanner: 0 known dependency vulnerabilities.',
          30,
          30,
        );
      }
    }
    if (typeof tools.clangFormatIssues === 'number') {
      const cfEv = tools.clangFormatDetails?.length ? tools.clangFormatDetails.join(', ') : undefined;
      if (tools.clangFormatIssues > 0) {
        const lost = Math.min(10, Math.ceil(tools.clangFormatIssues / 5));
        addCheck(findings, 'style', 'info', 'clang-format-drift', `clang-format flagged ${tools.clangFormatIssues} formatting issue(s).`, 10 - lost, 10, cfEv);
      } else {
        addCheck(findings, 'style', 'pass', 'clang-format-drift', 'clang-format: formatting clean.', 10, 10);
      }
    }
    if (typeof tools.cppcheckIssues === 'number') {
      const cppEv = tools.cppcheckDetails?.length ? tools.cppcheckDetails.join(' | ') : undefined;
      if (tools.cppcheckIssues > 0) {
        const lost = Math.min(25, tools.cppcheckIssues * 5);
        addCheck(findings, 'quality', 'warn', 'cppcheck-issues', `cppcheck flagged ${tools.cppcheckIssues} static C++ issue(s).`, 25 - lost, 25, cppEv);
      } else {
        addCheck(findings, 'quality', 'pass', 'cppcheck-issues', 'cppcheck: 0 static C++ issues.', 25, 25);
      }
    }
    if (typeof tools.lizardComplexFns === 'number') {
      const lizEv = tools.lizardDetails?.length ? tools.lizardDetails.join(' | ') : undefined;
      if (tools.lizardComplexFns > 0) {
        const lost = Math.min(30, tools.lizardComplexFns * 4);
        addCheck(
          findings,
          'quality',
          'warn',
          'lizard-complexity',
          `lizard flagged ${tools.lizardComplexFns} high-complexity function(s) (CCN > 15).`,
          30 - lost,
          30,
          lizEv,
        );
      } else {
        addCheck(
          findings,
          'quality',
          'pass',
          'lizard-complexity',
          'lizard: 0 high-complexity functions (CCN > 15).',
          30,
          30,
        );
      }
    }
    if (typeof tools.jscpdDupPercent === 'number' && tools.jscpdDupPercent > 8) {
      const jscpdEv = tools.jscpdDetails?.length ? tools.jscpdDetails.join(', ') : undefined;
      addCheck(findings, 'quality', 'warn', 'jscpd-duplication', `jscpd detected ${tools.jscpdDupPercent.toFixed(1)}% duplicated code.`, 0, 15, jscpdEv);
    }
    if (typeof tools.scorecardScore === 'number') {
      addCheck(findings, 'health', tools.scorecardScore >= 6 ? 'pass' : 'info', 'openssf-scorecard', `OpenSSF Scorecard: ${tools.scorecardScore.toFixed(1)}/10.`, tools.scorecardScore < 4 ? 0 : 10, 10);
    }
  }

  evaluateRepoHealthFromMeta(meta, allTreePaths, findings, true);

  const buckets = finalizeBuckets(findings);
  const slopWarning = detectAiSlopWarning(buckets, meta);
  return {
    scope: 'full',
    evaluatedAt: new Date().toISOString(),
    overallScore: computeOverallScore(buckets),
    ...(slopWarning ? { slopWarning } : {}),
    buckets,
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

  const buckets = finalizeBuckets(findings);
  return {
    scope: 'tree',
    evaluatedAt: new Date().toISOString(),
    overallScore: computeOverallScore(buckets),
    buckets,
  };
}
