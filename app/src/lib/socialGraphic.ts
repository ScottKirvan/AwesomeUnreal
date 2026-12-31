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

export const CHIP_ICON_KEYS = [
  'plug',
  'wrench',
  'layers',
  'image',
  'book',
  'cpu',
  'terminal',
  'sparkles',
  'code',
  'gamepad',
] as const;

export type ChipIconKey = (typeof CHIP_ICON_KEYS)[number];

export const CHIP_ICON_PATHS: Record<ChipIconKey, string> = {
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  sparkles: '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  gamepad: '<line x1="6" x2="10" y1="12" y2="12"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="15" x2="15.01" y1="13" y2="13"/><line x1="18" x2="18.01" y1="11" y2="11"/><rect width="20" height="12" x="2" y="6" rx="2"/>',
};

const CATEGORY_GROUP_ICONS: Record<string, ChipIconKey> = {
  plugins: 'plug',
  'tools-and-integrations': 'wrench',
  'templates-and-sample-projects': 'layers',
  'assets-and-media': 'image',
  'documentation-and-learning': 'book',
  other: 'cpu',
};

export interface SocialGraphicOptions {
  id: string;
  name: string;
  category: string;
  categoryGroupSlug?: string | null;
  color?: SocialGraphicColor | null;
  pattern?: SocialGraphicPattern | null;
  icon?: ChipIconKey | string | null;
}

export interface ChipSpec {
  iconKey: ChipIconKey;
  svgPaths: string;
  gradientCss: string;
}

interface PaletteSpec {
  hue: number;
  saturation: number;
  lightness: number;
  defaultPattern: SocialGraphicPattern;
}

const COLOR_PRESETS: Record<SocialGraphicColor, PaletteSpec> = {
  indigo: { hue: 222, saturation: 22, lightness: 73, defaultPattern: 'grid' },
  teal: { hue: 186, saturation: 21, lightness: 71, defaultPattern: 'circuit' },
  amber: { hue: 34, saturation: 24, lightness: 74, defaultPattern: 'hex' },
  emerald: { hue: 156, saturation: 20, lightness: 72, defaultPattern: 'waves' },
  crimson: { hue: 346, saturation: 20, lightness: 74, defaultPattern: 'hex' },
  slate: { hue: 212, saturation: 17, lightness: 72, defaultPattern: 'grid' },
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

function resolveIconKey(options: SocialGraphicOptions): ChipIconKey {
  const custom = options.icon?.trim().toLowerCase() as ChipIconKey | undefined;
  if (custom && custom in CHIP_ICON_PATHS) return custom;
  const slug = options.categoryGroupSlug?.trim().toLowerCase() ?? '';
  if (slug && slug in CATEGORY_GROUP_ICONS) return CATEGORY_GROUP_ICONS[slug];
  return 'cpu';
}

export function resolveChipSpec(options: SocialGraphicOptions): ChipSpec {
  const palette = resolvePalette(options);
  const hash = hashString(options.id || options.name || 'awesome-unreal');
  const hueShift = (hash % 15) - 7;
  const hue = ((palette.hue + hueShift) % 360 + 360) % 360;
  const iconKey = resolveIconKey(options);
  const c1 = hsl(hue, 62, 54);
  const c2 = hsl((hue + 28) % 360, 56, 42);
  return {
    iconKey,
    svgPaths: CHIP_ICON_PATHS[iconKey],
    gradientCss: `linear-gradient(135deg, ${c1}, ${c2})`,
  };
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
  const sat = Math.max(8, Math.min(72, Math.round(s)));
  const light = Math.max(12, Math.min(92, Math.round(l)));
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

function buildPatternLayer(
  pattern: SocialGraphicPattern,
  hue: number,
  sat: number,
  hash: number,
): string {
  const line = hsl(hue, sat + 4, 46);

  if (pattern === 'circuit') {
    const offset = (hash % 3) * 24;
    return [
      `<g fill="none" stroke="${line}" stroke-width="1.5" stroke-opacity="0.24" stroke-linecap="round" stroke-linejoin="round">`,
      `  <path d="M 0 ${112 + offset} H 240" />`,
      `  <path d="M 0 432 H 236 Q 276 432 276 472 V 640" />`,
      `  <path d="M 0 510 H 126 Q 158 510 158 542 V 640" />`,
      `  <path d="M 910 0 V 144 Q 910 172 938 172 H 1040" />`,
      `  <path d="M 1126 0 V 302 Q 1126 330 1154 330 H 1280" />`,
      `</g>`,
    ].join('\n');
  }

  if (pattern === 'waves') {
    const shift = (hash % 4) * 14;
    return [
      `<g fill="none" stroke="${line}" stroke-width="1.75" stroke-opacity="0.2">`,
      `  <path d="M -30 ${130 + shift} C 220 ${60 + shift}, 480 ${210 - shift}, 840 ${120 + shift} S 1140 ${70 + shift}, 1310 ${160 - shift}" />`,
      `  <path d="M -30 ${510 + shift} C 240 ${440 - shift}, 540 ${580 + shift}, 900 ${490 - shift} S 1160 ${450 - shift}, 1310 ${530 + shift}" />`,
      `</g>`,
    ].join('\n');
  }

  if (pattern === 'hex') {
    const xShift = (hash % 4) * 16;
    return [
      `<g fill="none" stroke="${line}" stroke-width="1.5" stroke-opacity="0.22">`,
      `  <path d="M 0 116 H ${210 + xShift} L ${250 + xShift} 156 V 260" />`,
      `  <path d="M ${1020 - xShift} 0 V 110 L ${1060 - xShift} 150 H 1280" />`,
      `  <path d="M 0 512 H ${240 + xShift} L ${276 + xShift} 548 V 640" />`,
      `  <path d="M ${980 - xShift} 640 V 536 L ${1020 - xShift} 496 H 1280" />`,
      `</g>`,
    ].join('\n');
  }

  // 'grid'
  return [
    `<g fill="none" stroke="${line}" stroke-width="1.5" stroke-opacity="0.22">`,
    `  <path d="M 0 108 H 280" />`,
    `  <path d="M 0 434 H 240 Q 276 434 276 470 V 640" />`,
    `  <path d="M 914 0 V 142 Q 914 172 944 172 H 1280" />`,
    `  <path d="M 1126 0 V 300 Q 1126 330 1156 330 H 1280" />`,
    `</g>`,
  ].join('\n');
}

function buildSilhouettes(hue: number, sat: number, hash: number, iconKey: ChipIconKey): string {
  const cardLight = hsl(hue - 4, sat - 4, 88);
  const cardMid = hsl(hue, sat - 2, 82);
  const headerBar = hsl(hue + 2, sat + 6, 56);
  const darkInk = hsl(hue + 2, sat + 8, 52);
  const barSoft = hsl(hue, sat, 76);
  const iconPaths = CHIP_ICON_PATHS[iconKey];

  const dx = (hash % 3) * 10 - 10;
  const dy = ((hash >> 3) % 3) * 8 - 8;

  // 5x4 dot matrix in bottom-right
  const dots: string[] = [];
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      dots.push(`<rect x="${1136 + c * 15}" y="${436 + r * 15}" width="6" height="6" rx="1.5" />`);
    }
  }

  return [
    // Soft translucent background blocks along edges (Google Play style)
    `<g fill="${cardLight}" fill-opacity="0.34">`,
    `  <rect x="-32" y="158" width="136" height="420" rx="28" />`,
    `  <rect x="-12" y="254" width="212" height="148" rx="24" />`,
    `  <rect x="812" y="92" width="176" height="58" rx="29" />`,
    `  <circle cx="1160" cy="40" r="138" />`,
    `  <rect x="946" y="378" width="366" height="294" rx="46" />`,
    `  <rect x="916" y="492" width="112" height="184" rx="56" />`,
    `</g>`,
    `<g fill="${cardMid}" fill-opacity="0.28">`,
    `  <rect x="1152" y="242" width="160" height="146" rx="28" />`,
    `  <path d="M 1042 480 A 90 90 0 0 0 1042 640 Z" />`,
    `</g>`,

    // Top-left mini frosted card
    `<g transform="translate(${140 + dx} ${62 + dy})">`,
    `  <rect x="0" y="0" width="188" height="88" rx="10" fill="${cardLight}" fill-opacity="0.46" />`,
    `  <path d="M 0 10 Q 0 0 10 0 H 178 Q 188 0 188 10 V 24 H 0 Z" fill="${headerBar}" fill-opacity="0.55" />`,
    `  <line x1="82" y1="112" x2="188" y2="112" stroke="${darkInk}" stroke-width="3" stroke-dasharray="9 9" stroke-opacity="0.55" />`,
    `</g>`,

    // Bottom-left frosted window card + arc
    `<g transform="translate(${218 + dx} ${470 + dy})">`,
    `  <circle cx="192" cy="122" r="56" fill="${cardLight}" fill-opacity="0.42" />`,
    `  <path d="M 192 22 A 76 76 0 0 1 258 76" fill="none" stroke="${cardLight}" stroke-width="6" stroke-opacity="0.65" />`,
    `  <rect x="0" y="0" width="174" height="110" rx="10" fill="${cardLight}" fill-opacity="0.78" />`,
    `  <path d="M 0 10 Q 0 0 10 0 H 164 Q 174 0 174 10 V 22 H 0 Z" fill="${headerBar}" fill-opacity="0.72" />`,
    `  <rect x="28" y="42" width="66" height="8" rx="4" fill="${darkInk}" fill-opacity="0.58" />`,
    `  <rect x="28" y="60" width="110" height="7" rx="3.5" fill="${barSoft}" fill-opacity="0.85" />`,
    `  <rect x="28" y="76" width="84" height="7" rx="3.5" fill="${barSoft}" fill-opacity="0.7" />`,
    `</g>`,

    // Top-right frosted window card + arc
    `<g transform="translate(${992 - dx} ${100 + dy})">`,
    `  <path d="M -56 122 A 76 76 0 0 0 16 190" fill="none" stroke="${cardLight}" stroke-width="14" stroke-opacity="0.46" />`,
    `  <rect x="0" y="0" width="188" height="114" rx="10" fill="${cardLight}" fill-opacity="0.82" />`,
    `  <path d="M 0 10 Q 0 0 10 0 H 178 Q 188 0 188 10 V 22 H 0 Z" fill="${headerBar}" fill-opacity="0.74" />`,
    `  <rect x="22" y="40" width="8" height="7" rx="2" fill="${darkInk}" fill-opacity="0.55" />`,
    `  <rect x="22" y="56" width="8" height="7" rx="2" fill="${darkInk}" fill-opacity="0.45" />`,
    `  <rect x="22" y="72" width="8" height="7" rx="2" fill="${darkInk}" fill-opacity="0.45" />`,
    `  <rect x="48" y="40" width="62" height="7" rx="3.5" fill="${darkInk}" fill-opacity="0.58" />`,
    `  <rect x="48" y="56" width="112" height="7" rx="3.5" fill="${barSoft}" fill-opacity="0.85" />`,
    `  <rect x="48" y="72" width="88" height="7" rx="3.5" fill="${barSoft}" fill-opacity="0.7" />`,
    `</g>`,

    // Dot matrix & subtle dash line in bottom-right
    `<g fill="${headerBar}" fill-opacity="0.38">${dots.join('')}</g>`,
    `<line x1="872" y1="546" x2="1062" y2="546" stroke="${darkInk}" stroke-width="2.5" stroke-dasharray="60 12 10 12" stroke-opacity="0.48" />`,

    // Category SVG silhouettes (clean corner motifs, never competing with center text)
    `<g fill="none" stroke="${cardLight}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.7">`,
    `  <g transform="translate(184 318) scale(3.8)">${iconPaths}</g>`,
    `</g>`,
    `<g fill="none" stroke="${darkInk}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.52">`,
    `  <g transform="translate(972 418) scale(7.2) rotate(-18 12 12)">${iconPaths}</g>`,
    `</g>`,
  ].join('\n');
}

export function generateSocialGraphicSvg(options: SocialGraphicOptions): string {
  const palette = resolvePalette(options);
  const pattern = resolvePattern(options, palette);
  const iconKey = resolveIconKey(options);
  const hash = hashString(options.id || options.name || 'awesome-unreal');

  const hueShift = (hash % 15) - 7;
  const hue = ((palette.hue + hueShift) % 360 + 360) % 360;
  const sat = palette.saturation;
  const baseLight = palette.lightness;

  const bgTop = hsl(hue, sat, baseLight + 2);
  const bgBottom = hsl(hue + 4, sat + 2, baseLight - 4);
  const gradId = `sg-bg-${hash.toString(36)}`;

  const patternLayer = buildPatternLayer(pattern, hue, sat, hash);
  const silhouettesLayer = buildSilhouettes(hue, sat, hash, iconKey);

  const safeCategory = escapeXml((options.category || 'Unreal Engine').trim().toUpperCase());
  const pillTextWidth = Math.max(120, Math.min(440, safeCategory.length * 10 + 44));
  const pillX = (SOCIAL_GRAPHIC_WIDTH - pillTextWidth) / 2;

  const { lines, fontSize } = wrapTitleLines(options.name);
  const titleStartY = lines.length === 1 ? 348 : 322;
  const lineHeight = Math.round(fontSize * 1.24);
  const titleColor = hsl(hue + 4, sat + 8, 16);
  const titleElements = lines
    .map((line, i) => {
      const y = titleStartY + i * lineHeight;
      return `<text x="640" y="${y}" text-anchor="middle" fill="${titleColor}" font-family="Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif" font-size="${fontSize}" font-weight="700" letter-spacing="-0.02em">${escapeXml(line)}</text>`;
    })
    .join('\n  ');

  const accentBarColor = hsl(hue, sat + 16, 42);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SOCIAL_GRAPHIC_WIDTH} ${SOCIAL_GRAPHIC_HEIGHT}" width="${SOCIAL_GRAPHIC_WIDTH}" height="${SOCIAL_GRAPHIC_HEIGHT}" role="img" aria-label="${escapeXml(options.name)}">`,
    `  <defs>`,
    `    <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">`,
    `      <stop offset="0%" stop-color="${bgTop}" />`,
    `      <stop offset="100%" stop-color="${bgBottom}" />`,
    `    </linearGradient>`,
    `  </defs>`,
    `  <rect x="0" y="0" width="${SOCIAL_GRAPHIC_WIDTH}" height="${SOCIAL_GRAPHIC_HEIGHT}" fill="url(#${gradId})" />`,
    `  <g id="pattern-${pattern}">`,
    `    ${patternLayer}`,
    `  </g>`,
    `  <g id="silhouettes">`,
    `    ${silhouettesLayer}`,
    `  </g>`,
    `  <g id="category-pill">`,
    `    <rect x="${pillX}" y="220" width="${pillTextWidth}" height="36" rx="18" fill="rgba(255, 255, 255, 0.55)" stroke="rgba(15, 23, 42, 0.14)" stroke-width="1" />`,
    `    <text x="640" y="243" text-anchor="middle" fill="${titleColor}" font-family="Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif" font-size="13" font-weight="600" letter-spacing="0.08em">${safeCategory}</text>`,
    `  </g>`,
    `  ${titleElements}`,
    `  <rect x="604" y="${titleStartY + lines.length * lineHeight - 10}" width="72" height="3" rx="1.5" fill="${accentBarColor}" opacity="0.65" />`,
    `</svg>`,
  ].join('\n');
}

export function socialGraphicDataUri(options: SocialGraphicOptions): string {
  const svg = generateSocialGraphicSvg(options);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
