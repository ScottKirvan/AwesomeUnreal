import { defineConfig } from 'vitepress'
import { writeBuildEnvironment } from '../../build-environment.mjs'
import { siteAddress, siteEnvironment } from '../../site-address.mjs'
import { webAnalyticsLoader } from '../../web-analytics.mjs'

const environment = siteEnvironment()
const analyticsLoader = webAnalyticsLoader(environment)

export default defineConfig({
  title: "AwesomeUnreal",
  description: "TODO - Replace with your project description.",
  base: siteAddress(environment).docsBase,
  buildEnd: (siteConfig) => writeBuildEnvironment(siteConfig.outDir, environment),
  head: analyticsLoader ? [['script', {}, `addEventListener('DOMContentLoaded', () => {\n${analyticsLoader}\n})`]] : [],
  markdown: {
    externalLinks: { target: '_blank', rel: 'noopener' }
  },
  themeConfig: {
    nav: [
      { text: 'Home', link: '/' },
      { text: 'Docs', link: '/universe' },
      { text: 'GitHub', link: 'https://github.com/ScottKirvan/AwesomeUnreal', rel: 'noopener' }
    ],
    search: {
      provider: 'local'
    },
    sidebar: [
      {
        text: 'AwesomeUnreal Docs',
        items: [
          { text: 'Overview', link: '/' },
          { text: 'How Your Data Works', link: '/architecture' },
          { text: 'Au Universe', link: '/universe' },
          { text: 'Code Review Standards', link: '/code-review' },
        ]
      },
      {
        text: 'Appendix',
        items: [
          { text: 'Privacy Policy', link: '/privacy' }
        ]
      }
    ],
    socialLinks: [
      { icon: 'github', link: 'https://github.com/ScottKirvan/AwesomeUnreal' },
      { icon: 'discord', link: 'https://discord.gg/TN6XJSNK5Y' }
    ],
    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © Scott Kirvan'
    }
  }
})
