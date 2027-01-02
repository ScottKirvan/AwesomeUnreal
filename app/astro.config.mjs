import { defineConfig } from 'astro/config';
import { AstroPWAIntegration as AstroPWA } from '@vite-pwa/astro';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { writeBuildEnvironment } from '../build-environment.mjs';
import { siteAddress, siteEnvironment } from '../site-address.mjs';
import { BADGES_ENABLED } from './src/lib/badgeFeature.ts';

const environment = siteEnvironment();
const { origin, appBase } = siteAddress(environment);

export default defineConfig({
  site: origin,
  // Astro's BASE_URL keeps whichever form base is given in, and some pages use it
  // unstripped; the slash-less form keeps those URLs as they were before this setting.
  base: appBase === '/' ? appBase : appBase.slice(0, -1),
  output: 'static',
  integrations: [
    {
      name: 'site-environment',
      hooks: {
        'astro:build:done': ({ dir }) => writeBuildEnvironment(fileURLToPath(dir), environment),
      },
    },
    {
      name: 'member-badges',
      hooks: {
        'astro:config:setup': ({ injectRoute }) => {
          if (BADGES_ENABLED) injectRoute({ pattern: '/admin/badges', entrypoint: './src/pages/admin/_badges.astro' });
        },
        'astro:build:done': ({ dir }) => {
          if (!BADGES_ENABLED) rmSync(new URL('badges/', dir), { recursive: true, force: true });
        },
      },
    },
    AstroPWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Awesome Unreal',
        short_name: 'AwesomeUE',
        description: 'Open-source Unreal Engine plugins, tools, and resources.',
        theme_color: '#0f1117',
        background_color: '#0f1117',
        display: 'standalone',
        start_url: appBase,
        scope: appBase,
        icons: [
          {
            src: `${appBase}icon-192.png`,
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: `${appBase}icon-512.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: `${appBase}icon.svg`,
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      // The icons are precached by globPatterns at their file paths; listing them again
      // from the manifest would add a second spelling of each URL.
      includeManifestIcons: false,
      generateSW: {
        // Multi-page site: unknown URLs must reach the server's 404 page, not the home
        // page. Left unset, @vite-pwa/astro defaults this to the base path.
        navigateFallback: null,
        // App shell only. Offline use is not a goal, so detail pages, READMEs and data
        // files are cached when opened (runtimeCaching), not downloaded up front. No page but
        // the 404 is precached: a precached page is served before the network, so after a
        // deploy it showed the old page until the new service worker installed.
        globPatterns: ['404.html', '_astro/**/*.{js,css}', '*.{svg,png}'],
        runtimeCaching: [
          {
            // Serialized into sw.js, where self is the service worker's global scope, so
            // it can't refer to anything outside itself. The excluded paths are the
            // Worker's dynamic routes, which sit at the origin's root: under a root scope a
            // cached copy would be served in place of a live answer.
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              url.href.startsWith(self.registration.scope) &&
              !/^\/(api\/|mcp$|feeds\/rss\.xml$|admin(\/|$))/.test(url.pathname),
            // No networkTimeoutSeconds: while online the network answer is always used.
            handler: 'NetworkFirst',
            options: {
              cacheName: 'opened-pages',
              cacheableResponse: { statuses: [200] },
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 30 * 24 * 60 * 60,
                purgeOnQuotaError: true,
              },
            },
          },
        ],
        // An empty list stops @vite-pwa/astro adding its own transform, which strips
        // ".html" from every file as if each were a directory-format page: it collapses
        // readmes/<id>.html to "readmes" and leaves pages without a trailing slash.
        // Keeping real file paths lets Workbox's directoryIndex match "/page/" to
        // "page/index.html".
        manifestTransforms: [],
      },
    }),
  ],
});
