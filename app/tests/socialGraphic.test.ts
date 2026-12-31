import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SOCIAL_GRAPHIC_COLORS,
  SOCIAL_GRAPHIC_HEIGHT,
  SOCIAL_GRAPHIC_PATTERNS,
  SOCIAL_GRAPHIC_WIDTH,
  escapeXml,
  generateSocialGraphicSvg,
  resolveChipSpec,
  socialGraphicDataUri,
} from '../src/lib/socialGraphic.js';

describe('socialGraphic', () => {
  it('generates a 1280x640 SVG with viewBox and dimensions', () => {
    expect(SOCIAL_GRAPHIC_WIDTH).toBe(1280);
    expect(SOCIAL_GRAPHIC_HEIGHT).toBe(640);

    const svg = generateSocialGraphicSvg({
      id: 'ability-system-1',
      name: 'Gameplay Ability Helpers',
      category: 'Ability System',
      categoryGroupSlug: 'plugins',
    });

    expect(svg).toContain('viewBox="0 0 1280 640"');
    expect(svg).toContain('width="1280"');
    expect(svg).toContain('height="640"');
    expect(svg).toMatch(/text-anchor="middle" fill="hsl\(/);
    expect(svg).toContain('ABILITY SYSTEM');
    expect(svg).toContain('Gameplay Ability Helpers');
    expect(svg).toContain('<linearGradient id="sg-bg-');
    expect(svg).toContain('id="silhouettes"');
  });

  it('escapes XML special characters in plugin names, categories, and data URIs', () => {
    const raw = `A & B <Plugin> "Pro" 'v2'`;
    expect(escapeXml(raw)).toBe('A &amp; B &lt;Plugin&gt; &quot;Pro&quot; &#39;v2&#39;');

    const svg = generateSocialGraphicSvg({
      id: 'xml-escape-test',
      name: raw,
      category: 'Tools & CI <Beta>',
      categoryGroupSlug: 'tools-and-integrations',
    });

    expect(svg).not.toContain('<Plugin>');
    expect(svg).not.toContain('<Beta>');
    expect(svg).toContain('A &amp; B &lt;Plugin&gt; &quot;Pro&quot; &#39;v2&#39;');
    expect(svg).toContain('TOOLS &amp; CI &lt;BETA&gt;');

    const uri = socialGraphicDataUri({
      id: 'xml-escape-test',
      name: raw,
      category: 'Tools & CI <Beta>',
      categoryGroupSlug: 'tools-and-integrations',
    });
    expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const decoded = decodeURIComponent(uri.slice('data:image/svg+xml;charset=utf-8,'.length));
    expect(decoded).toBe(svg);
  });

  it('produces deterministic output per ID and varies tiles/hue within the same category', () => {
    const a1 = generateSocialGraphicSvg({
      id: 'plugin-alpha',
      name: 'Alpha Plugin',
      category: 'Networking',
      categoryGroupSlug: 'plugins',
    });
    const a2 = generateSocialGraphicSvg({
      id: 'plugin-alpha',
      name: 'Alpha Plugin',
      category: 'Networking',
      categoryGroupSlug: 'plugins',
    });
    const b = generateSocialGraphicSvg({
      id: 'plugin-beta-2',
      name: 'Alpha Plugin',
      category: 'Networking',
      categoryGroupSlug: 'plugins',
    });

    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
  });

  it('supports all category group palettes and custom color/pattern overrides', () => {
    const groups = [
      'plugins',
      'tools-and-integrations',
      'templates-and-sample-projects',
      'assets-and-media',
      'documentation-and-learning',
    ];
    const groupSvgs = groups.map((categoryGroupSlug) =>
      generateSocialGraphicSvg({
        id: 'same-id',
        name: 'Sample Resource',
        category: 'Sample',
        categoryGroupSlug,
      }),
    );
    expect(new Set(groupSvgs).size).toBe(groups.length);

    for (const color of SOCIAL_GRAPHIC_COLORS) {
      for (const pattern of SOCIAL_GRAPHIC_PATTERNS) {
        const svg = generateSocialGraphicSvg({
          id: 'override-test',
          name: 'Override Test',
          category: 'Graphics',
          categoryGroupSlug: 'plugins',
          color,
          pattern,
        });
        expect(svg).toContain(`id="pattern-${pattern}"`);
      }
    }
  });

  it('wraps long multi-word plugin names across two lines without failing', () => {
    const svg = generateSocialGraphicSvg({
      id: 'long-name-1',
      name: 'Unreal Engine Procedural World Generation Framework Toolkit',
      category: 'Framework',
      categoryGroupSlug: 'plugins',
    });
    const textMatches =
      svg.match(/<text x="640" y="(?:3\d\d|4\d\d)" text-anchor="middle" fill="hsl\([^"]+\)"/g) ?? [];
    expect(textMatches.length).toBe(2);
  });

  it('documents Recommended size: 1280×640px on the listing edit page and ogImage on the detail page', () => {
    const resourcePage = readFileSync(
      resolve(import.meta.dirname, '../src/pages/resources/[id].astro'),
      'utf8',
    );
    const editPage = readFileSync(
      resolve(import.meta.dirname, '../src/pages/profile/plugin/edit.astro'),
      'utf8',
    );
    expect(editPage).toContain('Recommended size: 1280×640px');
    expect(resourcePage).toContain('ogImage={heroImageUrl}');
    expect(resourcePage).toContain('id="resource-title-chip"');
  });

  it('resolves category-themed chip icons and supports maintainer custom icon/color overrides', () => {
    expect(resolveChipSpec({ id: 'a', name: 'P', category: 'AI', categoryGroupSlug: 'plugins' }).iconKey).toBe('plug');
    expect(resolveChipSpec({ id: 'b', name: 'T', category: 'CI', categoryGroupSlug: 'tools-and-integrations' }).iconKey).toBe('wrench');
    expect(resolveChipSpec({ id: 'c', name: 'S', category: 'Demo', categoryGroupSlug: 'templates-and-sample-projects' }).iconKey).toBe('layers');
    expect(resolveChipSpec({ id: 'd', name: 'M', category: 'Audio', categoryGroupSlug: 'assets-and-media' }).iconKey).toBe('image');
    expect(resolveChipSpec({ id: 'e', name: 'D', category: 'Docs', categoryGroupSlug: 'documentation-and-learning' }).iconKey).toBe('book');
    expect(resolveChipSpec({ id: 'f', name: 'O', category: 'Other', categoryGroupSlug: 'other' }).iconKey).toBe('cpu');

    const custom = resolveChipSpec({
      id: 'a',
      name: 'P',
      category: 'AI',
      categoryGroupSlug: 'plugins',
      icon: 'terminal',
      color: 'teal',
    });
    expect(custom.iconKey).toBe('terminal');
    expect(custom.gradientCss).toContain('linear-gradient(135deg,');
  });
});
