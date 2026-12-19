import type { FundingLink } from './types.js';

const PLATFORM_URL_BUILDERS: Record<string, (handle: string) => string> = {
  github: (h) => `https://github.com/sponsors/${h.replace(/^@/, '')}`,
  patreon: (h) => `https://www.patreon.com/${h}`,
  ko_fi: (h) => `https://ko-fi.com/${h}`,
  open_collective: (h) => `https://opencollective.com/${h}`,
  buy_me_a_coffee: (h) => `https://www.buymeacoffee.com/${h}`,
  liberapay: (h) => `https://liberapay.com/${h}`,
  polar: (h) => `https://polar.sh/${h}`,
};

function stripQuotes(s: string): string {
  return s.trim().replace(/^['"]|['"]$/g, '').trim();
}

function parseInlineOrSingle(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map(stripQuotes)
      .filter(Boolean);
  }
  const single = stripQuotes(trimmed);
  return single ? [single] : [];
}

export function parseFundingYaml(yaml: string): FundingLink[] {
  const links: FundingLink[] = [];
  let currentKey: string | null = null;

  for (const rawLine of yaml.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trimEnd();
    if (!line.trim()) continue;

    const listMatch = line.match(/^\s*-\s+(.+)$/);
    if (listMatch && currentKey) {
      const val = stripQuotes(listMatch[1]);
      if (val) pushFundingLink(links, currentKey, val);
      continue;
    }

    const kvMatch = line.match(/^([a-z0-9_]+)\s*:\s*(.*)$/i);
    if (!kvMatch) {
      currentKey = null;
      continue;
    }

    currentKey = kvMatch[1].toLowerCase();
    const values = parseInlineOrSingle(kvMatch[2]);
    for (const val of values) {
      pushFundingLink(links, currentKey, val);
    }
  }

  return links;
}

function pushFundingLink(links: FundingLink[], key: string, value: string): void {
  if (key === 'custom') {
    if (/^https?:\/\//i.test(value)) {
      links.push({ platform: 'custom', url: value });
    }
    return;
  }
  const builder = PLATFORM_URL_BUILDERS[key];
  if (builder) {
    links.push({ platform: key, url: builder(value) });
  }
}
