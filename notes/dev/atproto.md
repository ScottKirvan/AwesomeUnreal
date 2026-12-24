# AT Protocol (`atproto`) Lexicon & Indexing Spec

> **Status:** Draft Spec (Ready for Review)  
> **Companion Design Doc:** [design.md](design.md)  
> **Placeholder Namespace:** `org.awesomeunreal.*` *(replace with the reverse-DNS of your actual domain before publishing, e.g., `dev.yourapp.*`)*

---

## 1. How `atproto` Works Here (Plain-English Primer)

In AT Protocol, users don't store their data in your database—they store it in their own **Personal Data Server (PDS)** (for example, their Bluesky PDS). Your app acts as an **AppView**:

1. **Identity:** Users sign in with **ATProto OAuth**, which gives your app their **DID** (a permanent decentralized ID like `did:plc:...`, unlike a handle which can change).
2. **Records & Lexicons:** A **Lexicon** is a strict JSON schema defining what records a user's PDS can hold. Every record type has an **NSID** (reverse-domain name like `org.awesomeunreal.review`).
3. **Write Flow:** When a user submits a review or Project Stack in your PWA, your Cloudflare Worker writes the record to their PDS *and* immediately indexes it into **Cloudflare D1** so the UI updates with zero lag.
4. **Sync Flow (Jetstream):** Because users can edit or delete records outside your app, a lightweight **Jetstream** consumer listens to the `atproto` firehose filtered to `org.awesomeunreal.*` collections and updates/deletes rows in D1 accordingly.

> [!IMPORTANT]
> **Everything in an `atproto` PDS is public.** Never store private emails, API keys, or private drafts in Lexicon records. Everything below (reviews, code reviews, public Stacks, engine profiles, watchlists) is designed to be public community data.

---

## 2. Record Types Overview

| NSID | Record Key (`key`) | Purpose |
| :--- | :--- | :--- |
| `org.awesomeunreal.review` | `tid` (timestamp ID) | Star rating, text review, and structured UE compatibility report |
| `org.awesomeunreal.codeReview` | `tid` | Code-review attestation tied to a specific commit SHA or release tag |
| `org.awesomeunreal.stack` | `tid` | Shareable "Project Stack" (curated bundle of plugins/tools) |
| `org.awesomeunreal.profile` | `literal:self` (singleton) | User's saved "My Engine Profile" (default UE version, platforms, licenses) |
| `org.awesomeunreal.watch` | `tid` | Follows a specific listing for fork/compatibility/code-review alerts |
| `org.awesomeunreal.feed` | `tid` | Saved, shareable custom search-filter feed (powers dashboard & RSS) |
| `org.awesomeunreal.authorMeta` | `tid` | Verified author card overrides (tagline, repo/media images, docs link, UE tags) |

### Why `tid` vs. `literal:self`?
- **`literal:self`** means a user can only have **one** record of that type (e.g., `org.awesomeunreal.profile`, just like `app.bsky.actor.profile`).
- **`tid`** (Timestamp Identifier) lets a user create **many** records of that type (multiple reviews across different plugins, multiple Stacks, multiple watched items) without hitting PDS record size limits.

---

## 3. Canonical Subject Reference (`subjectUrl`)

All listings in `insthync/awesome-unreal` (and your fork) are uniquely identified by their URL—usually a GitHub repo URL. To prevent split reviews (e.g., `https://github.com/Foo/Bar` vs `http://github.com/foo/bar/`):

- **Rule:** Every record referencing a listing MUST store a **normalized canonical URI** in `subjectUrl`:
  - Lowercase scheme & host (`https://github.com/...`)
  - Strip trailing slashes and `.git` suffixes
  - Strip query/hash fragments unless required by a non-GitHub tool URL

---

## 4. Lexicon Schemas (Lexicon v1)

### 4.1 `org.awesomeunreal.review`
Stores a user's star rating, optional text review, and optional structured UE compatibility report.

```json
{
  "lexicon": 1,
  "id": "org.awesomeunreal.review",
  "defs": {
    "main": {
      "type": "record",
      "description": "A community review, star rating, and/or UE compatibility report for an Unreal Engine resource.",
      "key": "tid",
      "record": {
        "type": "object",
        "required": ["subjectUrl", "createdAt"],
        "properties": {
          "subjectUrl": {
            "type": "string",
            "format": "uri",
            "maxLength": 512,
            "description": "Canonical URL of the reviewed resource."
          },
          "rating": {
            "type": "integer",
            "minimum": 1,
            "maximum": 5,
            "description": "Optional 1-5 star rating."
          },
          "title": {
            "type": "string",
            "maxLength": 300,
            "maxGraphemes": 100
          },
          "body": {
            "type": "string",
            "maxLength": 10000,
            "maxGraphemes": 3000,
            "description": "Optional Markdown/plain-text review body."
          },
          "compatibility": {
            "type": "ref",
            "ref": "#ueCompatibility"
          },
          "createdAt": {
            "type": "string",
            "format": "datetime"
          }
        }
      }
    },
    "ueCompatibility": {
      "type": "object",
      "required": ["ueVersion", "status"],
      "properties": {
        "ueVersion": {
          "type": "string",
          "maxLength": 32,
          "description": "Engine version tested, e.g. '5.7', '5.8.1', or '4.27'."
        },
        "status": {
          "type": "string",
          "knownValues": ["works", "needs-patch", "broken"]
        },
        "platform": {
          "type": "string",
          "knownValues": ["Win64", "Linux", "Mac", "Android", "IOS"]
        },
        "notes": {
          "type": "string",
          "maxLength": 1000,
          "maxGraphemes": 300
        }
      }
    }
  }
}
```

---

### 4.2 `org.awesomeunreal.codeReview`
Separated from general reviews so code-review attestations can be pinned to a specific **commit SHA** or **release tag** and carry structured safety/architecture findings.

```json
{
  "lexicon": 1,
  "id": "org.awesomeunreal.codeReview",
  "defs": {
    "main": {
      "type": "record",
      "description": "A code-review attestation for a specific commit or release of an Unreal Engine repository.",
      "key": "tid",
      "record": {
        "type": "object",
        "required": ["subjectUrl", "verdict", "summary", "createdAt"],
        "properties": {
          "subjectUrl": {
            "type": "string",
            "format": "uri",
            "maxLength": 512
          },
          "commitSha": {
            "type": "string",
            "maxLength": 64,
            "description": "Git commit SHA reviewed (recommended for drift tracking)."
          },
          "releaseTag": {
            "type": "string",
            "maxLength": 64
          },
          "verdict": {
            "type": "string",
            "knownValues": ["clean", "caution", "flagged"]
          },
          "flags": {
            "type": "array",
            "maxLength": 16,
            "items": {
              "type": "string",
              "knownValues": [
                "prebuilt-binaries",
                "network-calls",
                "file-system-access",
                "missing-license",
                "editor-only",
                "runtime-module"
              ]
            }
          },
          "summary": {
            "type": "string",
            "maxLength": 10000,
            "maxGraphemes": 3000
          },
          "createdAt": {
            "type": "string",
            "format": "datetime"
          }
        }
      }
    }
  }
}
```

---

### 4.3 `org.awesomeunreal.stack`
A shareable **Project Stack**—curated lists of plugins/tools that can be shared by URL or 1-click installed into a `.uproject` via the Companion Unreal Editor Plugin or CLI.

```json
{
  "lexicon": 1,
  "id": "org.awesomeunreal.stack",
  "defs": {
    "main": {
      "type": "record",
      "description": "A curated, shareable bundle of Unreal Engine plugins and tools.",
      "key": "tid",
      "record": {
        "type": "object",
        "required": ["name", "items", "createdAt"],
        "properties": {
          "name": {
            "type": "string",
            "maxLength": 200,
            "maxGraphemes": 80
          },
          "description": {
            "type": "string",
            "maxLength": 2000,
            "maxGraphemes": 600
          },
          "targetUeVersion": {
            "type": "string",
            "maxLength": 32,
            "description": "Intended Unreal Engine version, e.g. '5.8' or '5.9'."
          },
          "items": {
            "type": "array",
            "maxLength": 100,
            "items": {
              "type": "ref",
              "ref": "#stackItem"
            }
          },
          "createdAt": {
            "type": "string",
            "format": "datetime"
          }
        }
      }
    },
    "stackItem": {
      "type": "object",
      "required": ["subjectUrl"],
      "properties": {
        "subjectUrl": {
          "type": "string",
          "format": "uri",
          "maxLength": 512
        },
        "note": {
          "type": "string",
          "maxLength": 500,
          "maxGraphemes": 160
        }
      }
    }
  }
}
```

---

### 4.4 `org.awesomeunreal.profile`
Singleton (`literal:self`) storing the user's **"My Engine Profile"** default filters and optional public profile fields (with optional sync from `app.bsky.actor.profile` or a linked GitHub profile, plus local overrides).

- **Profile Resolution & Sync:**
  - **Fallback (`custom` / handle):** Users without a Bluesky profile (`app.bsky.actor.profile`) are never required to create one; their resolved `@handle` (plus any fields in `org.awesomeunreal.profile`) serves as the base profile.
  - **Source Sync (`bsky` / `github`):** Users may choose `bsky` (if `app.bsky.actor.profile` exists on their PDS) or `github` (if linked in `github_links`) as their sync source. Any fields explicitly set in `org.awesomeunreal.profile` act as local overrides on top of the synced source.
  - **When Sync Runs:** The AppView re-syncs the chosen source into D1 automatically **on login**, and provides a **manual "Re-sync Profile" button** on the user's profile/dashboard.
  - **Social & Credits Links:** Supports up to 8 links (`links[]`), including Unreal/portfolio sites (`artstation`, `epic`, `fab`, `github`, `youtube`, `itch`, `discord`) and game/film credits databases (**MobyGames**, **IGDB**, **IMDb**).
  - **`[Proposed — unconfirmed]` Optional Rich Profile Fields:** Extend `org.awesomeunreal.profile` with optional `bannerUrl` (URI), `headline` (1-line role/title), `location`, and `techStack` (structured object or arrays for engine versions, DCC/tools, languages/workflows, and specializations) to support rich public profiles and compact member directory cards.

```json
{
  "lexicon": 1,
  "id": "org.awesomeunreal.profile",
  "defs": {
    "main": {
      "type": "record",
      "description": "User's default Unreal Engine project profile and optional public display profile.",
      "key": "literal:self",
      "record": {
        "type": "object",
        "properties": {
          "profileSource": {
            "type": "string",
            "knownValues": ["custom", "bsky", "github"],
            "description": "Optional upstream source to sync display fields from (local fields override)."
          },
          "displayName": {
            "type": "string",
            "maxLength": 200,
            "maxGraphemes": 64
          },
          "bio": {
            "type": "string",
            "maxLength": 2000,
            "maxGraphemes": 300
          },
          "avatarUrl": {
            "type": "string",
            "format": "uri",
            "maxLength": 512
          },
          "websiteUrl": {
            "type": "string",
            "format": "uri",
            "maxLength": 512
          },
          "links": {
            "type": "array",
            "maxLength": 8,
            "items": {
              "type": "ref",
              "ref": "#profileLink"
            }
          },
          "ueVersion": {
            "type": "string",
            "maxLength": 32
          },
          "platforms": {
            "type": "array",
            "maxLength": 10,
            "items": {
              "type": "string",
              "knownValues": ["Win64", "Linux", "Mac", "Android", "IOS"]
            }
          },
          "allowedLicenses": {
            "type": "array",
            "maxLength": 20,
            "items": {
              "type": "string",
              "maxLength": 64
            }
          },
          "updatedAt": {
            "type": "string",
            "format": "datetime"
          }
        }
      }
    },
    "profileLink": {
      "type": "object",
      "required": ["url"],
      "properties": {
        "platform": {
          "type": "string",
          "knownValues": [
            "mobygames",
            "imdb",
            "igdb",
            "artstation",
            "epic",
            "fab",
            "github",
            "youtube",
            "vimeo",
            "bluesky",
            "mastodon",
            "linkedin",
            "x",
            "discord",
            "itch",
            "website",
            "other"
          ]
        },
        "label": {
          "type": "string",
          "maxLength": 64,
          "maxGraphemes": 32
        },
        "url": {
          "type": "string",
          "format": "uri",
          "maxLength": 512
        }
      }
    }
  }
}
```

---

### 4.5 `org.awesomeunreal.watch`
Tracks which listings a user is watching for alerts (new active UE5 forks, compatibility updates, or code-review flags).

```json
{
  "lexicon": 1,
  "id": "org.awesomeunreal.watch",
  "defs": {
    "main": {
      "type": "record",
      "description": "Subscription to updates for a specific Unreal Engine resource.",
      "key": "tid",
      "record": {
        "type": "object",
        "required": ["subjectUrl", "createdAt"],
        "properties": {
          "subjectUrl": {
            "type": "string",
            "format": "uri",
            "maxLength": 512
          },
          "createdAt": {
            "type": "string",
            "format": "datetime"
          }
        }
      }
    }
  }
}
```

---

### 4.6 `org.awesomeunreal.feed`
A saved, shareable custom search-filter feed for the user's dashboard and RSS subscriptions.

```json
{
  "lexicon": 1,
  "id": "org.awesomeunreal.feed",
  "defs": {
    "main": {
      "type": "record",
      "description": "A saved, shareable search-filter feed for Unreal Engine resources.",
      "key": "tid",
      "record": {
        "type": "object",
        "required": ["name", "query", "createdAt"],
        "properties": {
          "name": {
            "type": "string",
            "maxLength": 200,
            "maxGraphemes": 80
          },
          "description": {
            "type": "string",
            "maxLength": 1000,
            "maxGraphemes": 300
          },
          "query": {
            "type": "ref",
            "ref": "#feedQuery"
          },
          "createdAt": {
            "type": "string",
            "format": "datetime"
          }
        }
      }
    },
    "feedQuery": {
      "type": "object",
      "properties": {
        "q": {
          "type": "string",
          "maxLength": 256
        },
        "categories": {
          "type": "array",
          "maxLength": 40,
          "items": { "type": "string", "maxLength": 64 }
        },
        "ueVersions": {
          "type": "array",
          "maxLength": 20,
          "items": { "type": "string", "maxLength": 32 }
        },
        "licenses": {
          "type": "array",
          "maxLength": 20,
          "items": { "type": "string", "maxLength": 64 }
        },
        "moduleType": {
          "type": "string",
          "knownValues": ["runtime", "editor", "all"]
        },
        "minRating": {
          "type": "integer",
          "minimum": 1,
          "maximum": 5
        }
      }
    }
  }
}
```

---

### 4.7 `org.awesomeunreal.authorMeta`
Allows a **verified repository author** (verified server-side via GitHub OAuth in D1) to customize their listing card—pinning existing repo/README images, adding a tagline/docs link, or correcting UE version tags.

```json
{
  "lexicon": 1,
  "id": "org.awesomeunreal.authorMeta",
  "defs": {
    "main": {
      "type": "record",
      "description": "Verified author metadata overrides and media selections for an Unreal Engine listing.",
      "key": "tid",
      "record": {
        "type": "object",
        "required": ["subjectUrl", "updatedAt"],
        "properties": {
          "subjectUrl": {
            "type": "string",
            "format": "uri",
            "maxLength": 512
          },
          "tagline": {
            "type": "string",
            "maxLength": 300,
            "maxGraphemes": 120
          },
          "docsUrl": {
            "type": "string",
            "format": "uri",
            "maxLength": 512
          },
          "ueVersions": {
            "type": "array",
            "maxLength": 20,
            "items": { "type": "string", "maxLength": 32 }
          },
          "media": {
            "type": "array",
            "maxLength": 5,
            "items": {
              "type": "ref",
              "ref": "#mediaItem"
            }
          },
          "updatedAt": {
            "type": "string",
            "format": "datetime"
          }
        }
      }
    },
    "mediaItem": {
      "type": "object",
      "required": ["url"],
      "properties": {
        "url": {
          "type": "string",
          "format": "uri",
          "maxLength": 512,
          "description": "Existing repo/README image URL or optional R2-hosted WebP URL."
        },
        "alt": {
          "type": "string",
          "maxLength": 300,
          "maxGraphemes": 100
        }
      }
    }
  }
}
```

---

## 5. AppView Indexing & Moderation Rules

Because `atproto` is an open network, anyone can write records to their own PDS. Your Cloudflare AppView enforces the rules on **what gets indexed and displayed**:

1. **Catalog Allowlist:** Only index `review`, `codeReview`, and `watch` records whose `subjectUrl` matches a known listing in your catalog (prevents random spam URLs from polluting D1).
2. **One Active Rating per `(did, subjectUrl)`:** A user can post multiple `review` records over time (e.g., testing UE 5.6 then UE 5.8), *but* for the aggregate **star rating** on a card, the AppView counts only each DID's **most recent** `rating` for that `subjectUrl`.
3. **Commit-Drift Detection on Code Reviews:** When indexing a `codeReview`, compare its `commitSha` against the listing's current `headSha` in D1. If they differ, display a *"Reviewed at earlier commit"* indicator.
4. **Trust / Label Tiers:**
   - Maintain a small config list of **trusted/maintainer DIDs** (for highlighted maintainer code reviews) and a **blocked DIDs list** (to drop spam/abusive accounts from D1 queries).
   - If a user deletes a record from their PDS (observed via Jetstream `delete` event), delete the corresponding row from D1 immediately.
5. **Private App Data Stays in D1 (Not `atproto`):** Resource submission PR tracking, **Discord Webhook URLs**, and **GitHub OAuth verification tokens/links** belong in your D1 database keyed by the user's DID—never trust unverified identity claims in a public PDS record.
6. **Verified Author Gate for `authorMeta`:** Only index/apply an `org.awesomeunreal.authorMeta` record if the `author_did` has a server-verified `github_links` entry in D1 whose `github_login` matches the listing's `githubOwner` (in `resources.record_json`).
