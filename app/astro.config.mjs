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
        name: 'Awesome Unreal Marketplace',
        short_name: 'AwesomeUE',
        description: 'Open-source Unreal Engine plugin and tool marketplace.',
        theme_color: '#0f1117',
        background_color: '#0f1117',
        display: 'standalone',
        start_url: '/AwesomeUnreal/app/',
        scope: '/AwesomeUnreal/app/',
        icons: [
          {
            src: '/AwesomeUnreal/app/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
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
