import { defineConfig } from 'vitepress'
import { siteAddress } from '../../site-address.mjs'

export default defineConfig({
  title: "AwesomeUnreal",
  description: "TODO - Replace with your project description.",
  base: siteAddress().docsBase,
  themeConfig: {
    nav: [
      { text: 'Home', link: '/' },
      { text: 'GitHub', link: 'https://github.com/ScottKirvan/AwesomeUnreal' }
    ],
    sidebar: [
      {
        text: 'AwesomeUnreal Docs',
        items: [
          { text: 'Overview', link: '/' },
          { text: 'Awesome Universe', link: '/universe' },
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
