import { defineConfig } from 'astro/config';
import { AstroPWAIntegration as AstroPWA } from '@vite-pwa/astro';

export default defineConfig({
  site: 'https://scottkirvan.github.io',
  base: '/AwesomeUnreal/app',
  output: 'static',
  integrations: [
    AstroPWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Awesome Unreal',
        short_name: 'AwesomeUE',
        description: 'Open-source Unreal Engine plugins, tools, and resources.',
        theme_color: '#0f1117',
        background_color: '#0f1117',
        display: 'standalone',
        start_url: '/AwesomeUnreal/app/',
        scope: '/AwesomeUnreal/app/',
        icons: [
          {
            src: '/AwesomeUnreal/app/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/AwesomeUnreal/app/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/AwesomeUnreal/app/icon.svg',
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
        globPatterns: ['**/*.{css,js,html,svg,png,json,xml}'],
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
