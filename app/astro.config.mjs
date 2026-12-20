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
      generateSW: {
        navigateFallback: '/AwesomeUnreal/app/',
        globPatterns: ['**/*.{css,js,html,svg,json,xml}'],
      },
    }),
  ],
});
