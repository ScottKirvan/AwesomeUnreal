---
title: Privacy Policy
description: Privacy Policy for Awesome Unreal.
---

# Privacy Policy

*Last updated: December 30, 2026*

Awesome Unreal is an independent, community-maintained Unreal Engine catalog and resource directory. We aim to collect as little personal data as possible.

## What Data We Store Locally (Browser)

- **Preferences:** UI state (such as your last search URL for the Back button) is stored locally in your browser's `localStorage` or `sessionStorage`. It is never sent to our servers.
- **PWA / Offline Cache:** Our service worker caches public catalog assets locally in your browser for offline browsing and faster loads.

## Third-Party Services & External Requests

- **GitHub & GitHub Pages:** Public catalog data, repository metadata, avatars, and README images are fetched from GitHub (`github.com`, `api.github.com`, `raw.githubusercontent.com`, and `repository-images.githubusercontent.com`). When your browser loads avatars, images, or triggers an admin refresh, GitHub's standard privacy policy applies.
- **Resource Submissions:** The Submit a Resource form sends the name, URL, category and description you enter to our server, which stores them in Cloudflare D1 to vet the resource; accepted resources are published in the public catalog. The form uses [Cloudflare Turnstile](https://www.cloudflare.com/privacypolicy/) to block automated spam, which runs in your browser. Your IP address is passed to Turnstile's verification and used to limit how often one address can submit.
- **External Links:** Clicking repository, sponsor, documentation, Discord, or Ko-fi links takes you to third-party sites governed by their respective privacy policies.

## Server Logs

- When your browser or another client requests a page or calls our API, our hosting (Cloudflare Workers) records a log of the request: the time, the URL without its query string, the method and response status, request headers (which include your IP address, browser user agent and referring page), and approximate location. These logs are kept for up to 7 days and are used to run the site, investigate errors and abuse, and understand how the site is used.

## Analytics

- We use [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/) to understand how the site is used: pages viewed, referring sites and page-load performance. Cloudflare says its beacon sets no cookies and stores nothing in your browser, discards your IP address at the nearest Cloudflare data center, and doesn't log query strings. It only runs on the live site, not on test or preview copies of it.
- We may add our own measurements of how the site is used, such as searches and which resources are opened, to improve its recommendations. This page will say so when we do.
- We do not run ad trackers or sell user data.

## Future Community Features (AT Protocol & Cloudflare)

- When member sign-in (`atproto` DID), reviews, stars, hearts, and stacks are enabled, your public social records live in your own AT Protocol Personal Data Server (PDS) repository, while operational authorization state (roles, scopes, and moderation labels) is stored in Cloudflare D1/KV.

## Contact

Questions or privacy requests can be opened via [GitHub Issues](https://github.com/ScottKirvan/AwesomeUnreal/issues) or in our [Discord community](https://discord.gg/TN6XJSNK5Y).
