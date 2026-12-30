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
  indigo: { hue: 228, saturation: 28, lightness: 17, defaultPattern: 'grid' },
  teal: { hue: 178, saturation: 26, lightness: 16, defaultPattern: 'circuit' },
  amber: { hue: 34, saturation: 26, lightness: 16, defaultPattern: 'hex' },
  emerald: { hue: 154, saturation: 24, lightness: 16, defaultPattern: 'waves' },
  crimson: { hue: 346, saturation: 25, lightness: 16, defaultPattern: 'hex' },
  slate: { hue: 215, saturation: 18, lightness: 16, defaultPattern: 'grid' },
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
  const s1 = hsl(hue + 4, sat + 5, 32);
  const s2 = hsl(hue - 6, sat + 2, 28);
  const cx1 = 150 + (hash % 90);
  const cy1 = 140 + ((hash >> 3) % 70);
  const cx2 = 1040 + ((hash >> 6) % 90);
  const cy2 = 460 + ((hash >> 9) % 70);
  const rot = (hash % 5) * 9 - 18;

  return [
    `<g fill="${s1}" fill-opacity="0.24">`,
    `  <circle cx="${cx1}" cy="${cy1}" r="145" />`,
    `  <rect x="${cx2 - 130}" y="${cy2 - 130}" width="260" height="260" rx="44" transform="rotate(${rot} ${cx2} ${cy2})" />`,
    `</g>`,
    `<g fill="none" stroke="${s2}" stroke-width="28" stroke-opacity="0.22">`,
    `  <circle cx="${1060 - (hash % 80)}" cy="${130 + ((hash >> 4) % 50)}" r="110" />`,
    `  <rect x="${120 + ((hash >> 5) % 60)}" y="${410 + ((hash >> 7) % 40)}" width="180" height="180" rx="32" />`,
    `</g>`,
  ].join('\n');
}

export function generateSocialGraphicSvg(options: SocialGraphicOptions): string {
  const palette = resolvePalette(options);
  const pattern = resolvePattern(options, palette);
  const hash = hashString(options.id || options.name || 'awesome-unreal');

  const hueShift = (hash % 21) - 10;
  const hue = ((palette.hue + hueShift) % 360 + 360) % 360;
  const sat = palette.saturation;
  const baseLight = palette.lightness;

  // 4x2 tonal patchwork grid (each tile 320x320)
  const tileWidth = SOCIAL_GRAPHIC_WIDTH / 4;
  const tileHeight = SOCIAL_GRAPHIC_HEIGHT / 2;
  const lightnessOffsets = [-4, 1, -2, 3, 2, -3, 4, -1];
  const tiles: string[] = [];

  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const idx = row * 4 + col;
      const hashOffset = (((hash >> (idx * 3)) & 3) - 1) * 1.5;
      const step = lightnessOffsets[(idx + (hash % 8)) % lightnessOffsets.length];
      const tileColor = hsl(
        hue + ((idx % 2 === 0 ? 1 : -1) * ((hash >> idx) & 1) * 3),
        sat + ((idx % 3) - 1) * 2,
        baseLight + step + hashOffset,
      );
      tiles.push(
        `<rect x="${col * tileWidth}" y="${row * tileHeight}" width="${tileWidth}" height="${tileHeight}" fill="${tileColor}" />`,
      );
    }
  }

  const patternLayer = buildPatternLayer(pattern, hue, sat, hash);
  const silhouettesLayer = buildSilhouettes(hue, sat, hash);

  const safeCategory = escapeXml((options.category || 'Unreal Engine').trim().toUpperCase());
  const pillTextWidth = Math.max(120, Math.min(440, safeCategory.length * 10 + 44));
  const pillX = (SOCIAL_GRAPHIC_WIDTH - pillTextWidth) / 2;

  const { lines, fontSize } = wrapTitleLines(options.name);
  const titleStartY = lines.length === 1 ? 352 : 326;
  const lineHeight = Math.round(fontSize * 1.24);
  const titleElements = lines
    .map((line, i) => {
      const y = titleStartY + i * lineHeight;
      return `<text x="640" y="${y}" text-anchor="middle" fill="#f8fafc" font-family="Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif" font-size="${fontSize}" font-weight="700" letter-spacing="-0.02em">${escapeXml(line)}</text>`;
    })
    .join('\n  ');

  const accentBarColor = hsl(hue, sat + 14, 58);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SOCIAL_GRAPHIC_WIDTH} ${SOCIAL_GRAPHIC_HEIGHT}" width="${SOCIAL_GRAPHIC_WIDTH}" height="${SOCIAL_GRAPHIC_HEIGHT}" role="img" aria-label="${escapeXml(options.name)}">`,
    `  <g id="patchwork-grid">`,
    `    ${tiles.join('\n    ')}`,
    `  </g>`,
    `  <g id="silhouettes">`,
    `    ${silhouettesLayer}`,
    `  </g>`,
    `  <g id="pattern-${pattern}">`,
    `    ${patternLayer}`,
    `  </g>`,
    `  <rect x="0" y="0" width="${SOCIAL_GRAPHIC_WIDTH}" height="${SOCIAL_GRAPHIC_HEIGHT}" fill="rgba(11, 14, 20, 0.28)" />`,
    `  <g id="category-pill">`,
    `    <rect x="${pillX}" y="220" width="${pillTextWidth}" height="38" rx="19" fill="rgba(15, 23, 42, 0.56)" stroke="rgba(248, 250, 252, 0.22)" stroke-width="1.5" />`,
    `    <text x="640" y="244" text-anchor="middle" fill="#e2e8f0" font-family="Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif" font-size="14" font-weight="600" letter-spacing="0.08em">${safeCategory}</text>`,
    `  </g>`,
    `  ${titleElements}`,
    `  <rect x="596" y="${titleStartY + lines.length * lineHeight - 10}" width="88" height="4" rx="2" fill="${accentBarColor}" opacity="0.85" />`,
    `</svg>`,
  ].join('\n');
}

export function socialGraphicDataUri(options: SocialGraphicOptions): string {
  const svg = generateSocialGraphicSvg(options);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
