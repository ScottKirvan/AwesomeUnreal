import authorMetaSchema from '../../lexicons/authorMeta.json';
import codeReviewSchema from '../../lexicons/codeReview.json';
import feedSchema from '../../lexicons/feed.json';
import profileSchema from '../../lexicons/profile.json';
import reviewSchema from '../../lexicons/review.json';
import stackSchema from '../../lexicons/stack.json';
import watchSchema from '../../lexicons/watch.json';
import { buildNsid, LEXICON_NAMESPACE, type LexiconName, parseNsid } from './namespace.js';
import type {
  LexiconDocument,
  LexiconObjectDef,
  LexiconPropertyDef,
  LexiconRecordMap,
} from './types.js';

const BASE_SCHEMAS: Record<LexiconName, LexiconDocument> = {
  review: reviewSchema as unknown as LexiconDocument,
  codeReview: codeReviewSchema as unknown as LexiconDocument,
  stack: stackSchema as unknown as LexiconDocument,
  profile: profileSchema as unknown as LexiconDocument,
  watch: watchSchema as unknown as LexiconDocument,
  feed: feedSchema as unknown as LexiconDocument,
  authorMeta: authorMetaSchema as unknown as LexiconDocument,
};

export function getLexiconSchema(
  name: LexiconName,
  namespace: string = LEXICON_NAMESPACE,
): LexiconDocument {
  const base = BASE_SCHEMAS[name];
  return {
    ...base,
    id: buildNsid(name, namespace),
  };
}

export function getAllLexiconSchemas(
  namespace: string = LEXICON_NAMESPACE,
): Record<LexiconName, LexiconDocument> {
  return {
    review: getLexiconSchema('review', namespace),
    codeReview: getLexiconSchema('codeReview', namespace),
    stack: getLexiconSchema('stack', namespace),
    profile: getLexiconSchema('profile', namespace),
    watch: getLexiconSchema('watch', namespace),
    feed: getLexiconSchema('feed', namespace),
    authorMeta: getLexiconSchema('authorMeta', namespace),
  };
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: ValidationIssue[] };

const textEncoder = new TextEncoder();
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).length;
}

export function graphemeLength(value: string): number {
  let count = 0;
  for (const _ of graphemeSegmenter.segment(value)) {
    count += 1;
  }
  return count;
}

const URI_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function isValidUri(value: string): boolean {
  if (!value || /\s/.test(value) || !URI_SCHEME_PATTERN.test(value)) {
    return false;
  }
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

const DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidDatetime(value: string): boolean {
  const match = DATETIME_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;

  if (match[7] !== undefined) {
    const tzHour = Number(match[8]);
    const tzMinute = Number(match[9]);
    if (tzHour > 23 || tzMinute > 59) return false;
  }

  return !Number.isNaN(Date.parse(value));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateValue(
  value: unknown,
  def: LexiconPropertyDef,
  defs: LexiconDocument['defs'],
  path: string,
  errors: ValidationIssue[],
): void {
  if (def.type === 'ref') {
    if (!def.ref.startsWith('#')) {
      errors.push({ path, message: `Unsupported external ref "${def.ref}"` });
      return;
    }
    const targetName = def.ref.slice(1);
    const targetDef = defs[targetName];
    if (!targetDef || targetDef.type !== 'object') {
      errors.push({ path, message: `Unknown ref "${def.ref}"` });
      return;
    }
    validateObject(value, targetDef, defs, path, errors);
    return;
  }

  if (def.type === 'object') {
    validateObject(value, def, defs, path, errors);
    return;
  }

  if (def.type === 'array') {
    if (!Array.isArray(value)) {
      errors.push({ path, message: 'Expected an array' });
      return;
    }
    if (def.maxLength !== undefined && value.length > def.maxLength) {
      errors.push({
        path,
        message: `Array length ${value.length} exceeds maxLength ${def.maxLength}`,
      });
    }
    for (let i = 0; i < value.length; i += 1) {
      validateValue(value[i], def.items, defs, `${path}[${i}]`, errors);
    }
    return;
  }

  if (def.type === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      errors.push({ path, message: 'Expected an integer' });
      return;
    }
    if (def.minimum !== undefined && value < def.minimum) {
      errors.push({ path, message: `Value ${value} is less than minimum ${def.minimum}` });
    }
    if (def.maximum !== undefined && value > def.maximum) {
      errors.push({ path, message: `Value ${value} exceeds maximum ${def.maximum}` });
    }
    return;
  }

  if (def.type === 'string') {
    if (typeof value !== 'string') {
      errors.push({ path, message: 'Expected a string' });
      return;
    }
    if (def.maxLength !== undefined) {
      const bytes = utf8ByteLength(value);
      if (bytes > def.maxLength) {
        errors.push({
          path,
          message: `UTF-8 byte length ${bytes} exceeds maxLength ${def.maxLength}`,
        });
      }
    }
    if (def.maxGraphemes !== undefined) {
      const graphemes = graphemeLength(value);
      if (graphemes > def.maxGraphemes) {
        errors.push({
          path,
          message: `Grapheme count ${graphemes} exceeds maxGraphemes ${def.maxGraphemes}`,
        });
      }
    }
    // In ATProto Lexicon v1, `knownValues` is advisory/open; only `enum` is closed.
    if (def.enum !== undefined && !def.enum.includes(value)) {
      errors.push({
        path,
        message: `Value "${value}" is not one of enum: ${def.enum.join(', ')}`,
      });
    }
    if (def.format === 'uri' && !isValidUri(value)) {
      errors.push({ path, message: 'Expected a valid URI' });
    }
    if (def.format === 'datetime' && !isValidDatetime(value)) {
      errors.push({ path, message: 'Expected a valid RFC 3339 datetime' });
    }
  }
}

function validateObject(
  value: unknown,
  def: LexiconObjectDef,
  defs: LexiconDocument['defs'],
  path: string,
  errors: ValidationIssue[],
): void {
  if (!isPlainObject(value)) {
    errors.push({ path, message: 'Expected an object' });
    return;
  }

  if (def.required) {
    for (const key of def.required) {
      if (!(key in value) || value[key] === undefined) {
        errors.push({
          path: path ? `${path}.${key}` : key,
          message: `Missing required property "${key}"`,
        });
      }
    }
  }

  for (const [key, propDef] of Object.entries(def.properties)) {
    if (!(key in value) || value[key] === undefined) {
      continue;
    }
    const propPath = path ? `${path}.${key}` : key;
    validateValue(value[key], propDef, defs, propPath, errors);
  }
}

export function validateRecord<K extends LexiconName>(
  name: K,
  input: unknown,
  namespace: string = LEXICON_NAMESPACE,
): ValidationResult<LexiconRecordMap[K]> {
  const schema = getLexiconSchema(name, namespace);
  const errors: ValidationIssue[] = [];

  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ path: '', message: 'Expected a record object' }] };
  }

  if ('$type' in input && input.$type !== undefined) {
    if (typeof input.$type !== 'string' || input.$type !== schema.id) {
      errors.push({
        path: '$type',
        message: `Expected $type to be "${schema.id}"`,
      });
    }
  }

  validateObject(input, schema.defs.main.record, schema.defs, '', errors);

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: input as unknown as LexiconRecordMap[K] };
}

export function validateByNsid(
  nsid: string,
  input: unknown,
  namespace: string = LEXICON_NAMESPACE,
): ValidationResult<LexiconRecordMap[LexiconName]> {
  const name = parseNsid(nsid, namespace);
  if (!name) {
    return {
      ok: false,
      errors: [{ path: '', message: `Unknown Lexicon NSID "${nsid}"` }],
    };
  }
  return validateRecord(name, input, namespace);
}
