import { defineConfig } from 'vitepress'

export default defineConfig({
  title: "AwesomeUnreal",
  description: "TODO - Replace with your project description.",
  base: '/AwesomeUnreal/',
  themeConfig: {
    nav: [
      { text: 'Home', link: '/' },
      { text: 'Universe Guide', link: '/universe' },
      { text: 'Privacy', link: '/privacy' },
      { text: 'GitHub', link: 'https://github.com/ScottKirvan/AwesomeUnreal' }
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
