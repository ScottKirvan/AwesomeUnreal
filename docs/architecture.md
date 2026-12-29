# Data & Identity Architecture

Awesome Unreal is built around a simple principle: **browsing the catalog should never require an account**, and **when you do sign in, your public contributions should belong to you.**

To balance open data ownership with fast edge performance, Awesome Unreal pairs **ATProto (Authenticated Transfer Protocol)** user repositories with a **Cloudflare D1 AppView cache**.

---

## 1. Two-Layer Storage: Your PDS + Our D1 AppView

When you sign in with Bluesky / ATProto and create or update public community data, the Cloudflare Worker performs a **write-through** to two places at once:

1. **Your ATProto Personal Data Server (PDS)** — the canonical, user-owned record (`org.awesomeunreal.*`):
   - **Profile** (`org.awesomeunreal.profile`)
   - **Plugin Reviews & Compatibility Reports** (`org.awesomeunreal.review`)
   - **Project Stacks** (`org.awesomeunreal.stack`)
   - **Watchlist** (`org.awesomeunreal.watch`)
   - **Saved Search Feeds** (`org.awesomeunreal.feed`)
2. **Cloudflare D1 (AppView Cache)** — an indexed SQLite copy used exclusively to serve fast queries, search, and aggregations (such as average star ratings and compatibility counts) in milliseconds without polling every user's PDS on each page load.

### Why bother writing to the PDS if it's also in D1?

- **No platform lock-in:** Your reviews, stacks, and profile live in *your* ATProto repository, not trapped inside a proprietary database. Even if Awesome Unreal changes or goes away, your records stay with your account.
- **Open ecosystem interoperability:** Any third-party tool — such as an Unreal Engine 5.9 editor plugin, an IDE integration, or another community indexer — can read `org.awesomeunreal.stack` or `org.awesomeunreal.review` directly from the open ATProto network without needing an Awesome Unreal API key.
- **D1 makes the web fast:** Reading directly from distributed PDS servers for every visitor doesn't scale for SQL joins, filtering, or rating summaries. Treating D1 as an AppView index gives us both open ownership and edge speed.

---

## 2. What Stays Private in D1 & R2

Not everything belongs on a public ATProto repository. Private, security-sensitive, and site-governance data stays strictly in **Cloudflare D1** and **Cloudflare R2** — never written to your PDS:

- **OAuth sessions** (deleted on logout or expiry)
- **GitHub identity links** (`read:user read:org` verification only; GitHub access tokens are discarded immediately and never stored)
- **Private Discord webhook URLs** (bearer secrets for alerts)
- **Staff roles, moderation state, and audit logs**
- **Uploaded avatar and banner images** (stored as WebP in R2)
- **No behavioral tracking:** Awesome Unreal does not store page-view trackers, click logs, or user-agent histories.

---

## 3. Forward-Looking Flexibility

Using ATProto today is a forward-looking bet on open, user-owned developer data — without sacrificing practical flexibility:

- Because D1 already maintains a structured AppView copy of user-created content, Awesome Unreal can later support **additional sign-in providers** (such as Epic Games, GitHub, or Google) alongside Bluesky/ATProto without losing any existing user data.
- Users with a linked ATProto account can continue syncing public records to their PDS, while developers who prefer another login provider could still participate seamlessly.
