import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadCatalog } from './catalog.js';
import {
  canonicalNewsUrl,
  catalogReleasesToNewsItems,
  type NewsJournalData,
} from './newsIngestor.js';
import type { CatalogResource } from './types.js';

export type NewsSectionId = 'official' | 'tutorials' | 'industry' | 'underground' | 'releases';

export interface NewsItem {
  id: string;
  title: string;
  summary: string;
  section: NewsSectionId;
  sectionLabel: string;
  source: string;
  author: string;
  publishedAt: string;
  url: string;
  imageUrl?: string;
  hearts: number;
}

export interface NewsQuote {
  quote: string;
  attribution: string;
  sectionLabel: string;
  articleTitle: string;
  url: string;
  imageUrl?: string;
}

export interface NewsSectionGroup {
  id: NewsSectionId;
  title: string;
  subtitle: string;
  items: NewsItem[];
}

export const NEWS_LEAD: NewsItem = {
  id: 'ue5-release-highlights',
  title: 'Unreal Engine 5.5+ Rendering, MegaLights & Animation Workflows.',
  summary:
    'A closer look at how Epic’s latest rendering pipeline updates, Sequencer improvements, and StateTree enhancements are reshaping production workflows for indie teams and plugin authors.',
  section: 'official',
  sectionLabel: 'Official & Engine',
  source: 'Unreal Engine News',
  author: 'Epic Games Engineering',
  publishedAt: '2026-12-20',
  url: 'https://www.unrealengine.com/en-US/news',
  hearts: 48,
};

export const NEWS_FEATURED: NewsItem[] = [
  {
    id: 'william-faucher-lumen',
    title: 'Lighting Interiors Without Noise in UE5.',
    summary:
      'William Faucher walks through practical Lumen reflection bounces, MegaLights sampling budgets, and exposure tweaks that keep real-time interiors crisp without tanking frame times.',
    section: 'tutorials',
    sectionLabel: 'Tutorials & Video',
    source: 'William Faucher (YouTube)',
    author: 'William Faucher',
    publishedAt: '2026-12-19',
    url: 'https://www.youtube.com/@WilliamFaucher',
    hearts: 39,
  },
  {
    id: 'tom-looman-cpp-profiling',
    title: 'Finding Frame Spikes Fast with Unreal Insights.',
    summary:
      'Tom Looman breaks down custom trace channels, actor tick budgets, and lightweight C++ patterns to keep gameplay logic predictable at 60+ FPS.',
    section: 'tutorials',
    sectionLabel: 'C++ & Architecture',
    source: 'Tom Looman',
    author: 'Tom Looman',
    publishedAt: '2026-12-18',
    url: 'https://www.tomlooman.com',
    hearts: 52,
  },
  {
    id: 'benui-slate-commonui',
    title: 'Cleaner Gamepad Navigation with CommonUI & Slate.',
    summary:
      'Ben UI shares patterns for building responsive radial menus, input routing layers, and reusable focus widgets across PC and console builds.',
    section: 'tutorials',
    sectionLabel: 'UI & Slate',
    source: 'Ben UI',
    author: 'Ben UI',
    publishedAt: '2026-12-16',
    url: 'https://benui.ca',
    hearts: 31,
  },
];

export const NEWS_QUOTE: NewsQuote = {
  quote:
    '“Moving our combat abilities out of monolithic Blueprints into modular C++ plugins cut iteration time in half — and made every subsystem reusable across prototypes.”',
  attribution: 'Community Postmortem on Epic Dev Forums',
  sectionLabel: 'Forum Spotlight',
  articleTitle: 'Modular Plugin Architecture in Production',
  url: 'https://forums.unrealengine.com',
};

export const NEWS_SPOTLIGHT: NewsItem[] = [
  {
    id: 'gamefromscratch-ue-digest',
    title: 'Engine Release & EULA Digest for Indie Studios.',
    summary:
      'Gamefromscratch summarizes the newest Unreal Engine point release notes, Fab plugin licensing updates, and what small teams need to watch before shipping.',
    section: 'industry',
    sectionLabel: 'Spotlight',
    source: 'Gamefromscratch (YouTube)',
    author: 'Mike / Gamefromscratch',
    publishedAt: '2026-12-15',
    url: 'https://www.youtube.com/@gamefromscratch',
    hearts: 27,
  },
  {
    id: 'unreal-sensei-world-building',
    title: 'Procedural World Building with PCG & Nanite.',
    summary:
      'Unreal Sensei demonstrates combining PCG graph biomes with Nanite foliage and landscape spline tooling to iterate on large open environments quickly.',
    section: 'tutorials',
    sectionLabel: 'Deep Dive',
    source: 'Unreal Sensei (YouTube)',
    author: 'Unreal Sensei',
    publishedAt: '2026-12-12',
    url: 'https://www.youtube.com/@UnrealSensei',
    hearts: 44,
  },
];

export const NEWS_SECTIONS: NewsSectionGroup[] = [
  {
    id: 'official',
    title: 'Official & Engine',
    subtitle: 'Release notes, roadmap posts, and Epic Dev Community threads.',
    items: [
      {
        id: 'off-1',
        title: 'Unreal Engine 5.x Hotfix & Build Stability Notes.',
        summary:
          'Summary of shader compilation speedups, Chaos physics determinism fixes, and Live Coding stability improvements.',
        section: 'official',
        sectionLabel: 'Official & Engine',
        source: 'Unreal Engine RSS',
        author: 'Epic Games',
        publishedAt: '2026-12-20',
        url: 'https://www.unrealengine.com/rss',
        hearts: 24,
      },
      {
        id: 'off-2',
        title: 'Epic Dev Community: Best Practices for .uplugin Versioning.',
        summary:
          'Maintainers compare multi-engine branch strategies vs release-asset binaries for supporting 5.4 through 5.9.',
        section: 'official',
        sectionLabel: 'Official & Engine',
        source: 'Epic Dev Forums',
        author: 'UE Community',
        publishedAt: '2026-12-17',
        url: 'https://forums.unrealengine.com',
        hearts: 19,
      },
      {
        id: 'off-3',
        title: 'Fab & Open-Source Plugin Compatibility Checklist.',
        summary:
          'Guidance on module loading phases, StrictIncludes compliance, and IWYU headers for clean cross-platform builds.',
        section: 'official',
        sectionLabel: 'Official & Engine',
        source: 'Unreal Engine Docs',
        author: 'Epic Games',
        publishedAt: '2026-12-14',
        url: 'https://dev.epicgames.com/documentation/en-us/unreal-engine',
        hearts: 15,
      },
    ],
  },
  {
    id: 'tutorials',
    title: 'C++, UI & Tutorials',
    subtitle: 'High-signal technical articles and video breakdowns.',
    items: [
      {
        id: 'tut-1',
        title: 'Gameplay Ability System (GAS) Without Boilerplate.',
        summary:
          'Practical patterns for attribute sets, gameplay cues, and net-predicted abilities in multiplayer C++ projects.',
        section: 'tutorials',
        sectionLabel: 'C++, UI & Tutorials',
        source: 'Tom Looman',
        author: 'Tom Looman',
        publishedAt: '2026-12-18',
        url: 'https://www.tomlooman.com',
        hearts: 33,
      },
      {
        id: 'tut-2',
        title: 'Animating Slate & UMG Transitions cleanly in C++.',
        summary:
          'Using material-driven UI effects and lightweight widget pools to avoid GC hitches during HUD updates.',
        section: 'tutorials',
        sectionLabel: 'C++, UI & Tutorials',
        source: 'Ben UI',
        author: 'Ben UI',
        publishedAt: '2026-12-16',
        url: 'https://benui.ca',
        hearts: 22,
      },
      {
        id: 'tut-3',
        title: 'Cinematic Volumetric Fog & Movie Render Queue Tips.',
        summary:
          'William Faucher covers anti-aliasing settings, temporal sample counts, and denoiser artifacts in 5.x.',
        section: 'tutorials',
        sectionLabel: 'C++, UI & Tutorials',
        source: 'William Faucher',
        author: 'William Faucher',
        publishedAt: '2026-12-13',
        url: 'https://www.youtube.com/@WilliamFaucher',
        hearts: 29,
      },
    ],
  },
  {
    id: 'industry',
    title: 'Industry & Press',
    subtitle: 'Unreal-filtered headlines from across game development.',
    items: [
      {
        id: 'ind-1',
        title: 'How Mid-Size Studios Are Adopting UE5 Open-Source Tooling.',
        summary:
          'Studio tech directors share why open-source plugins and shared CI pipelines are replacing bespoke in-house forks.',
        section: 'industry',
        sectionLabel: 'Industry & Press',
        source: 'Game Developer',
        author: 'Game Developer Staff',
        publishedAt: '2026-12-19',
        url: 'https://www.gamedeveloper.com',
        hearts: 18,
      },
      {
        id: 'ind-2',
        title: 'Cross-Platform Shader Caching Benchmarks on Handheld PCs.',
        summary:
          'Measured PSO precaching wins and hitch reductions across Unreal Engine 5 titles on SteamOS and Windows.',
        section: 'industry',
        sectionLabel: 'Industry & Press',
        source: 'GamesIndustry.biz',
        author: 'GI.biz Tech',
        publishedAt: '2026-12-15',
        url: 'https://www.gamesindustry.biz',
        hearts: 21,
      },
      {
        id: 'ind-3',
        title: 'Indie Teams Compare Rider, VS, and Clang Toolchains for UE5.',
        summary:
          'Build-time benchmarks and IntelliSense responsiveness tips shared across Unreal C++ developers.',
        section: 'industry',
        sectionLabel: 'Industry & Press',
        source: 'GameDev.net',
        author: 'GameDev.net',
        publishedAt: '2026-12-11',
        url: 'https://www.gamedev.net',
        hearts: 14,
      },
    ],
  },
  {
    id: 'underground',
    title: 'Unreal Underground',
    subtitle: 'Text-only community tips, rumors, and fast-moving links (chronological).',
    items: [
      {
        id: 'ug-1',
        title: 'PSA: Check UE 5.9 StrictIncludes before tagging plugin releases.',
        summary:
          'Several popular GitHub plugins fail headless UBT builds on 5.9 due to missing CoreMinimal/Engine header includes.',
        section: 'underground',
        sectionLabel: 'Unreal Underground',
        source: 'Underground Tip',
        author: 'Anonymous',
        publishedAt: '2026-12-21',
        url: '#underground',
        hearts: 17,
      },
      {
        id: 'ug-2',
        title: 'Tip: Use `r.Lumen.Reflections.AsyncCompute 1` for VR / high-Hz targets.',
        summary:
          'Reported ~0.6ms GPU win on mid-range cards when paired with decoupled Niagara async ticks.',
        section: 'underground',
        sectionLabel: 'Unreal Underground',
        source: 'Underground Tip',
        author: 'Anonymous',
        publishedAt: '2026-12-20',
        url: '#underground',
        hearts: 26,
      },
      {
        id: 'ug-3',
        title: 'Rumor: Upcoming UBT incremental linking improvements in testing.',
        summary:
          'Early commits on GitHub suggest faster module relinking for large multi-plugin C++ projects.',
        section: 'underground',
        sectionLabel: 'Unreal Underground',
        source: 'Underground Rumor',
        author: 'Anonymous',
        publishedAt: '2026-12-18',
        url: '#underground',
        hearts: 31,
      },
    ],
  },
];

export function formatNewsDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).toUpperCase();
}

export function loadNewsJournal(options?: { resources?: CatalogResource[] }): NewsJournalData {
  const newsPath = path.resolve(process.cwd(), 'src/data/news.json');
  let journal: NewsJournalData | null = null;
  if (existsSync(newsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(newsPath, 'utf8')) as NewsJournalData;
      if (parsed?.lead && Array.isArray(parsed.featured) && Array.isArray(parsed.sections)) {
        journal = parsed;
      }
    } catch {
      // Fall back to curated defaults if news.json is malformed
    }
  }
  if (!journal) {
    journal = {
      generatedAt: new Date().toISOString(),
      sourcesOk: [],
      sourcesFailed: [],
      lead: NEWS_LEAD,
      featured: NEWS_FEATURED,
      quote: NEWS_QUOTE,
      spotlight: NEWS_SPOTLIGHT,
      sections: NEWS_SECTIONS,
    };
  }

  const resources = options?.resources ?? loadCatalog().resources;
  const releaseItems = catalogReleasesToNewsItems(resources);
  if (releaseItems.length === 0) return journal;

  const hasReleasesSection = journal.sections.some((s) => s.id === 'releases');
  const releasesGroup: NewsSectionGroup = {
    id: 'releases',
    title: 'Plugin Releases',
    subtitle: 'Latest tagged GitHub releases and changelogs from catalog plugins.',
    items: releaseItems,
  };
  const sections = hasReleasesSection
    ? journal.sections.map((s) => (s.id === 'releases' ? releasesGroup : s))
    : [...journal.sections, releasesGroup];

  const existingItems = journal.items ?? [];
  const seenUrls = new Set(existingItems.map((i) => canonicalNewsUrl(i.url)));
  const mergedItems = [
    ...existingItems,
    ...releaseItems.filter((i) => !seenUrls.has(canonicalNewsUrl(i.url))),
  ];

  return {
    ...journal,
    sections,
    ...(journal.items ? { items: mergedItems } : {}),
  };
}
