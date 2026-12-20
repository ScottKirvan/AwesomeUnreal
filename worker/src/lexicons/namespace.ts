/**
 * Single configurable NSID namespace for AwesomeUnreal ATProto Lexicons.
 *
 * Swap `LEXICON_NAMESPACE` once the permanent NSID domain is locked
 * (see `notes/dev/guardrails.md` §4).
 */
export const DEFAULT_LEXICON_NAMESPACE = 'org.awesomeunreal' as const;

export const LEXICON_NAMESPACE: string = DEFAULT_LEXICON_NAMESPACE;

export const LEXICON_NAMES = [
  'review',
  'codeReview',
  'stack',
  'profile',
  'watch',
  'feed',
  'authorMeta',
] as const;

export type LexiconName = (typeof LEXICON_NAMES)[number];

const NSID_NAMESPACE_PATTERN = /^[a-zA-Z]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z]([a-zA-Z0-9-]*[a-zA-Z0-9])?)+$/;

export function buildNsid(name: LexiconName, namespace: string = LEXICON_NAMESPACE): string {
  if (!NSID_NAMESPACE_PATTERN.test(namespace)) {
    throw new Error(`Invalid ATProto NSID namespace: "${namespace}"`);
  }
  return `${namespace}.${name}`;
}

export function getLexiconNsids(
  namespace: string = LEXICON_NAMESPACE,
): Record<LexiconName, string> {
  return {
    review: buildNsid('review', namespace),
    codeReview: buildNsid('codeReview', namespace),
    stack: buildNsid('stack', namespace),
    profile: buildNsid('profile', namespace),
    watch: buildNsid('watch', namespace),
    feed: buildNsid('feed', namespace),
    authorMeta: buildNsid('authorMeta', namespace),
  };
}

export const LEXICON_NSIDS: Readonly<Record<LexiconName, string>> =
  getLexiconNsids(LEXICON_NAMESPACE);

export function parseNsid(
  nsid: string,
  namespace: string = LEXICON_NAMESPACE,
): LexiconName | null {
  const prefix = `${namespace}.`;
  if (!nsid.startsWith(prefix)) {
    return null;
  }
  const suffix = nsid.slice(prefix.length);
  return (LEXICON_NAMES as readonly string[]).includes(suffix)
    ? (suffix as LexiconName)
    : null;
}
