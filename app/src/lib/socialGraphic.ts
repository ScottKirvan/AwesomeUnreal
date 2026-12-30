export const SOCIAL_GRAPHIC_WIDTH = 1280;
export const SOCIAL_GRAPHIC_HEIGHT = 640;

export type SocialGraphicColor =
  | 'indigo'
  | 'teal'
  | 'amber'
  | 'emerald'
  | 'crimson'
  | 'slate';

export type SocialGraphicPattern = 'grid' | 'circuit' | 'waves' | 'hex';

export const SOCIAL_GRAPHIC_COLORS: readonly SocialGraphicColor[] = [
  'indigo',
  'teal',
  'amber',
  'emerald',
  'crimson',
  'slate',
];

export const SOCIAL_GRAPHIC_PATTERNS: readonly SocialGraphicPattern[] = [
  'grid',
  'circuit',
  'waves',
  'hex',
];

export interface SocialGraphicOptions {
  id: string;
  name: string;
  category: string;
  categoryGroupSlug?: string | null;
  color?: SocialGraphicColor | null;
  pattern?: SocialGraphicPattern | null;
}

interface PaletteSpec {
  hue: number;
  saturation: number;
  lightness: number;
  defaultPattern: SocialGraphicPattern;
}

const COLOR_PRESETS: Record<SocialGraphicColor, PaletteSpec> = {
  indigo: { hue: 226, saturation: 20, lightness: 25, defaultPattern: 'grid' },
  teal: { hue: 184, saturation: 20, lightness: 24, defaultPattern: 'circuit' },
  amber: { hue: 32, saturation: 20, lightness: 23, defaultPattern: 'hex' },
  emerald: { hue: 158, saturation: 19, lightness: 23, defaultPattern: 'waves' },
  crimson: { hue: 344, saturation: 19, lightness: 24, defaultPattern: 'hex' },
  slate: { hue: 218, saturation: 16, lightness: 24, defaultPattern: 'grid' },
};

const CATEGORY_GROUP_PALETTES: Record<string, PaletteSpec> = {
  plugins: COLOR_PRESETS.indigo,
  'tools-and-integrations': COLOR_PRESETS.teal,
  'templates-and-sample-projects': COLOR_PRESETS.amber,
  'assets-and-media': COLOR_PRESETS.crimson,
  'documentation-and-learning': COLOR_PRESETS.emerald,
};

function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolvePalette(options: SocialGraphicOptions): PaletteSpec {
  if (options.color && options.color in COLOR_PRESETS) {
    return COLOR_PRESETS[options.color];
  }
  const slug = options.categoryGroupSlug?.trim().toLowerCase() ?? '';
  if (slug && slug in CATEGORY_GROUP_PALETTES) {
    return CATEGORY_GROUP_PALETTES[slug];
  }
  return COLOR_PRESETS.slate;
}

function resolvePattern(
  options: SocialGraphicOptions,
  palette: PaletteSpec,
): SocialGraphicPattern {
  if (options.pattern && SOCIAL_GRAPHIC_PATTERNS.includes(options.pattern)) {
    return options.pattern;
  }
  return palette.defaultPattern;
}

function wrapTitleLines(rawName: string): { lines: string[]; fontSize: number } {
  const clean = rawName.trim() || 'Awesome Unreal';
  if (clean.length <= 20) {
    return { lines: [clean], fontSize: 64 };
  }

  const words = clean.split(/\s+/);
  if (words.length === 1) {
    const truncated = clean.length > 28 ? `${clean.slice(0, 27)}…` : clean;
    return { lines: [truncated], fontSize: clean.length > 24 ? 50 : 56 };
  }

  const lines: string[] = [];
  let current = '';
  const maxCharsPerLine = 26;

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === 2) break;
    }
  }
  if (current && lines.length < 2) {
    lines.push(current);
  }

  if (lines.length === 2 && lines[1].length > 28) {
    lines[1] = `${lines[1].slice(0, 27)}…`;
  }

  const longest = Math.max(...lines.map((l) => l.length));
  const fontSize = longest > 24 ? 48 : lines.length > 1 ? 54 : 60;
  return { lines, fontSize };
}

function hsl(h: number, s: number, l: number): string {
  const hue = ((Math.round(h) % 360) + 360) % 360;
  const sat = Math.max(8, Math.min(48, Math.round(s)));
  const light = Math.max(8, Math.min(42, Math.round(l)));
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

function buildPatternLayer(
  pattern: SocialGraphicPattern,
  hue: number,
  sat: number,
  hash: number,
): string {
  const stroke = hsl(hue, sat + 6, 78);
  const fill = hsl(hue, sat + 4, 72);

  if (pattern === 'circuit') {
    const offset = (hash % 3) * 40;
    return [
      `<g fill="none" stroke="${stroke}" stroke-width="2" stroke-opacity="0.14" stroke-linecap="round" stroke-linejoin="round">`,
      `  <path d="M 80 ${120 + offset} H 320 V 260 H 540" />`,
      `  <path d="M 960 90 V 210 H 1140 V ${340 + offset}" />`,
      `  <path d="M 140 520 H 420 V 420 H 640" />`,
      `  <path d="M 740 540 V 430 H 1040 V 500 H 1200" />`,
      `</g>`,
      `<g fill="${fill}" fill-opacity="0.18">`,
      `  <circle cx="320" cy="260" r="6" />`,
      `  <circle cx="540" cy="260" r="5" />`,
      `  <circle cx="960" cy="210" r="6" />`,
      `  <circle cx="420" cy="420" r="5" />`,
      `  <circle cx="1040" cy="430" r="6" />`,
      `</g>`,
    ].join('\n');
  }

  if (pattern === 'waves') {
    const shift = (hash % 5) * 14;
    return [
      `<g fill="none" stroke="${stroke}" stroke-width="2.5" stroke-opacity="0.13">`,
      `  <path d="M -40 ${160 + shift} C 260 ${60 + shift}, 520 ${260 - shift}, 860 ${150 + shift} S 1180 ${80 + shift}, 1320 ${190 - shift}" />`,
      `  <path d="M -40 ${340 - shift} C 300 ${240 + shift}, 620 ${440 - shift}, 960 ${320 + shift} S 1200 ${260 + shift}, 1320 ${360 - shift}" />`,
      `  <path d="M -40 ${510 + shift} C 240 ${430 - shift}, 580 ${590 + shift}, 920 ${490 - shift} S 1180 ${450 - shift}, 1320 ${540 + shift}" />`,
      `</g>`,
    ].join('\n');
  }

  if (pattern === 'hex') {
    const xShift = (hash % 4) * 18;
    return [
      `<g fill="none" stroke="${stroke}" stroke-width="2" stroke-opacity="0.13">`,
      `  <polygon points="${180 + xShift},70 250,110 250,190 ${180 + xShift},230 110,190 110,110" />`,
      `  <polygon points="${1040 - xShift},120 1130,170 1130,270 ${1040 - xShift},320 950,270 950,170" />`,
      `  <polygon points="${260 + xShift},410 340,455 340,545 ${260 + xShift},590 180,545 180,455" />`,
      `  <polygon points="${1080 - xShift},390 1165,440 1165,540 ${1080 - xShift},590 995,540 995,440" />`,
      `</g>`,
    ].join('\n');
  }

  // 'grid'
  return [
    `<g stroke="${stroke}" stroke-width="1.5" stroke-opacity="0.11">`,
    `  <line x1="160" y1="0" x2="160" y2="640" />`,
    `  <line x1="480" y1="0" x2="480" y2="640" />`,
    `  <line x1="800" y1="0" x2="800" y2="640" />`,
    `  <line x1="1120" y1="0" x2="1120" y2="640" />`,
    `  <line x1="0" y1="160" x2="1280" y2="160" />`,
    `  <line x1="0" y1="480" x2="1280" y2="480" />`,
    `</g>`,
  ].join('\n');
}

function buildSilhouettes(hue: number, sat: number, hash: number): string {
  const s1 = hsl(hue + 2, sat + 4, 48);
  const s2 = hsl(hue - 4, sat + 2, 58);
  const lx1 = -40 + (hash % 40);
  const ly1 = 360 + ((hash >> 3) % 45);
  const rx1 = 980 + ((hash >> 5) % 40);
  const ry1 = -35 + ((hash >> 7) % 35);
  const rx2 = 1010 + ((hash >> 9) % 35);
  const ry2 = 330 + ((hash >> 11) % 35);

  return [
    `<g fill="${s1}" fill-opacity="0.16">`,
    `  <rect x="${lx1}" y="${ly1}" width="240" height="240" rx="28" />`,
    `  <rect x="${lx1 + 120}" y="${ly1 + 80}" width="150" height="150" rx="22" />`,
    `  <rect x="${rx1}" y="${ry1}" width="220" height="220" rx="26" />`,
    `  <rect x="${rx2}" y="${ry2}" width="210" height="210" rx="24" />`,
    `</g>`,
    `<g fill="none" stroke="${s2}" stroke-width="1.5" stroke-opacity="0.22">`,
    `  <line x1="70" y1="340" x2="70" y2="620" stroke-dasharray="4 6" />`,
    `  <line x1="30" y1="530" x2="360" y2="530" stroke-dasharray="4 6" />`,
    `  <line x1="940" y1="110" x2="1240" y2="110" />`,
    `  <line x1="1060" y1="20" x2="1060" y2="290" stroke-dasharray="4 6" />`,
    `  <circle cx="940" cy="110" r="7" />`,
    `  <circle cx="1140" cy="110" r="10" />`,
    `  <circle cx="1060" cy="480" r="8" />`,
    `  <circle cx="1210" cy="540" r="78" />`,
    `</g>`,
  ].join('\n');
}

export function generateSocialGraphicSvg(options: SocialGraphicOptions): string {
  const palette = resolvePalette(options);
  const pattern = resolvePattern(options, palette);
  const hash = hashString(options.id || options.name || 'awesome-unreal');

  const hueShift = (hash % 15) - 7;
  const hue = ((palette.hue + hueShift) % 360 + 360) % 360;
  const sat = palette.saturation;
  const baseLight = palette.lightness;

  const bgTop = hsl(hue, sat, baseLight + 3);
  const bgBottom = hsl(hue + 4, sat + 2, baseLight - 4);
  const gradId = `sg-bg-${hash.toString(36)}`;

  const patternLayer = buildPatternLayer(pattern, hue, sat, hash);
  const silhouettesLayer = buildSilhouettes(hue, sat, hash);

  const safeCategory = escapeXml((options.category || 'Unreal Engine').trim().toUpperCase());
  const pillTextWidth = Math.max(120, Math.min(440, safeCategory.length * 10 + 44));
  const pillX = (SOCIAL_GRAPHIC_WIDTH - pillTextWidth) / 2;

  const { lines, fontSize } = wrapTitleLines(options.name);
  const titleStartY = lines.length === 1 ? 348 : 322;
  const lineHeight = Math.round(fontSize * 1.24);
  const titleElements = lines
    .map((line, i) => {
      const y = titleStartY + i * lineHeight;
      return `<text x="640" y="${y}" text-anchor="middle" fill="#f8fafc" font-family="Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif" font-size="${fontSize}" font-weight="700" letter-spacing="-0.02em">${escapeXml(line)}</text>`;
    })
    .join('\n  ');

  const accentBarColor = hsl(hue, sat + 16, 62);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SOCIAL_GRAPHIC_WIDTH} ${SOCIAL_GRAPHIC_HEIGHT}" width="${SOCIAL_GRAPHIC_WIDTH}" height="${SOCIAL_GRAPHIC_HEIGHT}" role="img" aria-label="${escapeXml(options.name)}">`,
    `  <defs>`,
    `    <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">`,
    `      <stop offset="0%" stop-color="${bgTop}" />`,
    `      <stop offset="100%" stop-color="${bgBottom}" />`,
    `    </linearGradient>`,
    `  </defs>`,
    `  <rect x="0" y="0" width="${SOCIAL_GRAPHIC_WIDTH}" height="${SOCIAL_GRAPHIC_HEIGHT}" fill="url(#${gradId})" />`,
    `  <g id="pattern-${pattern}" opacity="0.55">`,
    `    ${patternLayer}`,
    `  </g>`,
    `  <g id="silhouettes">`,
    `    ${silhouettesLayer}`,
    `  </g>`,
    `  <g id="category-pill">`,
    `    <rect x="${pillX}" y="220" width="${pillTextWidth}" height="36" rx="18" fill="rgba(15, 23, 42, 0.34)" stroke="rgba(248, 250, 252, 0.2)" stroke-width="1" />`,
    `    <text x="640" y="243" text-anchor="middle" fill="#e2e8f0" font-family="Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif" font-size="13" font-weight="600" letter-spacing="0.08em">${safeCategory}</text>`,
    `  </g>`,
    `  ${titleElements}`,
    `  <rect x="604" y="${titleStartY + lines.length * lineHeight - 10}" width="72" height="3" rx="1.5" fill="${accentBarColor}" opacity="0.75" />`,
    `</svg>`,
  ].join('\n');
}

export function socialGraphicDataUri(options: SocialGraphicOptions): string {
  const svg = generateSocialGraphicSvg(options);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
