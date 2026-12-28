# News Aggregator Spec

> **Status:** Draft Spec (Brainstorming)  
> **Companion Docs:** `design.md` · `cloudflare.md` · `atproto.md`

---

## 1. Storage & Distribution

- **Primary Store:** Scheduled ingest writes normalized news items to **Cloudflare D1** (`GET /api/news`), after Stage 2—never client `localStorage`.
- **Optional `atproto` Syndication:** An official `@awesomeunreal...` `atproto` account can optionally cross-post curated/surfaced items so Bluesky/`atproto` users can follow, like, and reply natively while D1/`news.json` stays the reliable source of truth.

---

## 2. Candidate Sources

### Official & Industry RSS
- **[Unreal Engine News (RSS)](https://www.unrealengine.com/rss)** — Official announcements and tech blogs; sanitize XML on ingest to catch occasional parser quirks.
- **[GamesIndustry.biz News (RSS)](https://www.gamesindustry.biz/feed/news)** — Clean, reliable category feed (filter by `Unreal` keyword).
- **[GameDev.net (RSS)](https://www.gamedev.net/feed/)** — Standard RSS feed for general game dev news and articles (filter by `Unreal` keyword).
- **[Game Developer (RSS)](https://www.gamedeveloper.com/rss.xml)** — Clean industry-wide RSS feed with summaries and images (filter by `Unreal` keyword).

### Community Forums & Aggregators
- **[Epic Dev Community Forums](https://forums.unrealengine.com)** — Discourse-based; append `.rss` to any category or topic URL to track.
- **[r/unrealengine (RSS)](https://www.reddit.com/r/unrealengine/.rss)** — High-volume community feed; filter by flair or score before surfacing.

### YouTube (Atom via `channel_id`)
- **[Unreal Engine (YouTube)](https://www.youtube.com/@UnrealEngine)** — Official channel; supports standard YouTube Atom feeds via `channel_id`.
- **[William Faucher (YouTube)](https://www.youtube.com/@WilliamFaucher)** — Lighting, VFX, and cinematic UE5 coverage; syndicatable via YouTube Atom feed.
- **[Gamefromscratch (YouTube)](https://www.youtube.com/@gamefromscratch)** — Fast engine release and EULA digests; syndicatable via YouTube Atom feed.
- **[Unreal Sensei (YouTube)](https://www.youtube.com/@UnrealSensei)** — Major UE feature breakdowns and tutorials; syndicatable via YouTube Atom feed.

### Unreal C++ & UI Blogs
- **[Tom Looman](https://www.tomlooman.com)** — Low-volume, high-signal Unreal C++ and performance articles via standard RSS.
- **[Orfeas Eleftheriou (RSS)](https://orfeasel.com/feed)** — Older Unreal C++ tutorials; feed works but rarely updates.
- **[Ben UI (RSS)](https://benui.ca/feed.xml)** — Clean static XML feed focused on UMG and Slate UI.

### Manual / Authenticated Sources (Non-RSS)
- **[Unreal Source](https://www.unrealengine.com/news)** — Discord/newsletter community best treated as a manual discovery source (no public RSS).
- **[Epic Games on GitHub](https://github.com/EpicGames)** — Private behind account linking; requires authenticated API access rather than public RSS.

---

## 3. Ingest Guardrails

- **Deduplication:** Key items by canonical URL so cross-posted announcements aren't duplicated across feeds.
- **Keyword & Signal Filtering:** General industry feeds (`GamesIndustry.biz`, `GameDev.net`, `Game Developer`) and high-volume feeds (`r/unrealengine`) must pass Unreal keyword / flair / score filters before surfacing.
- **XML Resilience:** Sanitize malformed entities/control characters on ingest (especially `unrealengine.com/rss`) so one bad feed item doesn't abort the batch.

---

## 4. Unreal Underground *(User-Contributed News & Rumors)*

> *Inspired by **MaxUnderground**: low-tech, low-friction, high-signal community news and rumors without the heavy social-network baggage.*

- **Current page (`/underground/`):** before user posts exist, the page lists every site change, newest first: AwesomeUnreal releases (parsed from `notes/CHANGELOG.md`), each plugin's latest release and latest default-branch commit (or push), saved code reviews, and every ranked news item (`news.json` `items`). These come from the current catalog snapshot, so only the latest release and commit per plugin show. A D1 change log of what each enrichment run detects (added, removed, released, archived) is the planned next step. `[Proposed — unconfirmed]`

- **Format:** Strictly **text-only** (no images, no heavy media embeds) for fast scanning and minimal friction.
- **Contributors:** Supports **anonymous submissions** (protected by Turnstile / rate-limiting) as well as signed-in `atproto` members.
- **Discussion & Voting:** Supports comments, **hearts** (appreciation / Popular signal), and **up/down votes**.
- **Sort Order:** **Temporal (chronological) by default**—newest first rather than popularity-driven ranking.
- **Moderation:** Community **user flagging/reporting and up/down votes** act as the primary moderation metric (with `mod` AppView hide/label and `editor` popularity-nerf fallback in D1 when needed).

---

## 5. Ratings, Hearts, Flagging & Popularity

- **Plugins:** Ranked using **1–5 star ratings** (`org.awesomeunreal.review`), combined with log-scaled GitHub stars/forks (capped at `1,500` / `300`), 45-day recency decay on default-branch commits, and a `1.2×` UE 5.x bonus.
- **Reviews, News & Unreal Underground:** Use a **heart** system for appreciation and `Popular` ranking (time-decayed by age).
- **Flagging & Reporting:** Users can **flag or report** any item (plugins, reviews, news, or underground posts) into the moderation/curation queue.
- **Hide or Popularity Nerf:** From the queue, an `editor` (or `mod` for AppView content) can either **hide** the item or apply a **popularity nerf** (`popularityMultiplier` in D1, e.g., `0.0–1.0`, defaulting to `1.0`), which multiplies directly into `popularScore` so low-signal, gaming, or off-topic items sink without deleting user data.

