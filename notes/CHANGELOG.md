# Changelog

## [0.2.0](https://github.com/ScottKirvan/AwesomeUnreal/compare/v0.1.0...v0.2.0) (2026-12-22)


### Features

* add UE version presets, active filter chips, auto-hiding toolbar, and sidebar active pills ([8160ef8](https://github.com/ScottKirvan/AwesomeUnreal/commit/8160ef85ab07e1102b446f0c7372f2b69e80327b))
* make Current versions reset to default and No versions show zero plugins ([a6d15bd](https://github.com/ScottKirvan/AwesomeUnreal/commit/a6d15bde485c131b4e6c6d1739626cc1a8e39b46))
* refine UE version inference, archived ribbons, release assets, and privacy policy ([a53710b](https://github.com/ScottKirvan/AwesomeUnreal/commit/a53710b6df0f8fd9612da24651e36420ecacc86b))
* surface active filter chips in toolbar, highlight active sidebar groups, and remove All plugins button ([bb5dd88](https://github.com/ScottKirvan/AwesomeUnreal/commit/bb5dd88dc4b5703ebfcf6ddc23bc2b56cdc682e6))


### Bug Fixes

* fix Astro CSS scoping for filter chips/pills and restyle UE presets ([d439a14](https://github.com/ScottKirvan/AwesomeUnreal/commit/d439a149bb3941828471a2dfb3a8c6ee043c906f))
* only mark UE preset active on click and remove box on checked rows ([42f4030](https://github.com/ScottKirvan/AwesomeUnreal/commit/42f4030dc42f5dc7f4f9b91030a193ff16a4b894))
* remove docs-only deploy workflow to prevent app 404 ([4807d29](https://github.com/ScottKirvan/AwesomeUnreal/commit/4807d293d1d967d8979cf71d1377d58064893acb))
* **stage3:** treat Lexicon knownValues as advisory ([923a6d4](https://github.com/ScottKirvan/AwesomeUnreal/commit/923a6d44725325df1918cf82de4d2e94ee96012a))
* stop toggling is-active box on checked checkbox rows ([5424e45](https://github.com/ScottKirvan/AwesomeUnreal/commit/5424e454e025a382f97d932591a0035d23ff9db7))

## [0.1.0](https://github.com/ScottKirvan/AwesomeUnreal/compare/v0.0.0...v0.1.0) (2026-12-21)


### Features

* add app 404 page ([#49](https://github.com/ScottKirvan/AwesomeUnreal/pull/49))
* add Fab-style expandable category tree in left sidebar ([#59](https://github.com/ScottKirvan/AwesomeUnreal/pull/59))
* add red/yellow/green status dot and polling to Refresh Now ([#62](https://github.com/ScottKirvan/AwesomeUnreal/pull/62))
* add Sort modal with multi-key sorting and up/down direction ([#24](https://github.com/ScottKirvan/AwesomeUnreal/pull/24))
* add top bar nav (login/search/menu) and Fab-style left filter sidebar ([#59](https://github.com/ScottKirvan/AwesomeUnreal/pull/59))
* add UE Version sort option to Sort modal ([#25](https://github.com/ScottKirvan/AwesomeUnreal/pull/25))
* add unclaimed GitHub author avatar chips and profile stubs ([#61](https://github.com/ScottKirvan/AwesomeUnreal/pull/61))
* enrich .uplugin metadata, GitHub topics, and FUNDING.yml sponsor links ([#14](https://github.com/ScottKirvan/AwesomeUnreal/pull/14))
* enrich repository social preview images and render card thumbnails ([#60](https://github.com/ScottKirvan/AwesomeUnreal/pull/60))
* fall back to GitHub GraphQL fundingLinks for sponsor buttons ([#23](https://github.com/ScottKirvan/AwesomeUnreal/pull/23))
* hide archived repos by default via 'Show archived repos' toggle ([#21](https://github.com/ScottKirvan/AwesomeUnreal/pull/21))
* show profile avatar instead of text when logged in ([#59](https://github.com/ScottKirvan/AwesomeUnreal/pull/59))
* wire PWA manifest link, service worker registration, and PNG icons ([#47](https://github.com/ScottKirvan/AwesomeUnreal/pull/47))


### Bug Fixes

* fall back to {owner}/.github/HEAD/FUNDING.yml for sponsor links ([#19](https://github.com/ScottKirvan/AwesomeUnreal/pull/19))
* keep fresh repo data when only the GraphQL funding lookup fails ([#33](https://github.com/ScottKirvan/AwesomeUnreal/issues/33)) ([9c5efcc](https://github.com/ScottKirvan/AwesomeUnreal/commit/9c5efcca515f8ba5ae8204ee83bd52edf635e10a))
* keep stored admin PAT in localStorage on 401/403 ([#16](https://github.com/ScottKirvan/AwesomeUnreal/pull/16))
* let unknown URLs reach the 404 page instead of the home page ([#51](https://github.com/ScottKirvan/AwesomeUnreal/pull/51)), refs [#50](https://github.com/ScottKirvan/AwesomeUnreal/issues/50)
* make yaml a runtime dependency now that the enrich CLI reads workflow schedules ([#45](https://github.com/ScottKirvan/AwesomeUnreal/pull/45))
* pass workflow_dispatch inputs to deploy script via env ([#35](https://github.com/ScottKirvan/AwesomeUnreal/pull/35)), refs [#34](https://github.com/ScottKirvan/AwesomeUnreal/issues/34)
* precache only the app shell and cache pages when they are opened ([#51](https://github.com/ScottKirvan/AwesomeUnreal/pull/51)), refs [#50](https://github.com/ScottKirvan/AwesomeUnreal/issues/50)
* precache real file paths so the service worker installs ([#51](https://github.com/ScottKirvan/AwesomeUnreal/pull/51)), refs [#50](https://github.com/ScottKirvan/AwesomeUnreal/issues/50)
* record enrichment failures instead of publishing placeholders ([#33](https://github.com/ScottKirvan/AwesomeUnreal/issues/33)) ([f743893](https://github.com/ScottKirvan/AwesomeUnreal/commit/f743893969b17ed2aee8495eda9fb89225fd3ed9))
* report service worker registration failures to the console ([#51](https://github.com/ScottKirvan/AwesomeUnreal/pull/51)), refs [#50](https://github.com/ScottKirvan/AwesomeUnreal/issues/50)
* resolve README filename case-insensitively from git tree ([#22](https://github.com/ScottKirvan/AwesomeUnreal/pull/22))
* resync data-fork/.github mirror with the live Data Fork ([#36](https://github.com/ScottKirvan/AwesomeUnreal/pull/36)), refs [#31](https://github.com/ScottKirvan/AwesomeUnreal/issues/31)
* show all UE version tags on homepage cards ([#26](https://github.com/ScottKirvan/AwesomeUnreal/pull/26))
* size hand-started slice runs from the workflow schedule ([#41](https://github.com/ScottKirvan/AwesomeUnreal/issues/41)) ([#45](https://github.com/ScottKirvan/AwesomeUnreal/pull/45))

## 0.0.0 (2026-12-19)


### Features

* add /settings/ page for browser-local admin PAT ([e0f72f5](https://github.com/ScottKirvan/AwesomeUnreal/commit/e0f72f55ef92552a94706e570c86626e65bfe194))
* add incremental/single-item enrich and temporary Tailscale admin refresh ([713a6d5](https://github.com/ScottKirvan/AwesomeUnreal/commit/713a6d569cc708c27741b28fe5ba31eb41ed2010))
* add Stage 1 Astro PWA, enrichment pipeline, and deployment workflows ([1cab0e9](https://github.com/ScottKirvan/AwesomeUnreal/commit/1cab0e97912b70433c1743b9a44ea89980fd784e))
* cache enriched catalog on push and trigger deploy from data fork ([a88f7cd](https://github.com/ScottKirvan/AwesomeUnreal/commit/a88f7cd2f36a87e954f0a3ef5cca103d7b567b7e))
* make card and detail badges clickable filter links ([e7d5600](https://github.com/ScottKirvan/AwesomeUnreal/commit/e7d5600f01b3edc8f8ff6dc7e45ee8f79ff5b146))


### Bug Fixes

* check APP_DISPATCH_TOKEN in shell instead of workflow if expression ([a891db2](https://github.com/ScottKirvan/AwesomeUnreal/commit/a891db25a3fe1df3843f07fb42e968924b457c03))
* ensure [hidden] overrides flex display on filtered cards ([f181014](https://github.com/ScottKirvan/AwesomeUnreal/commit/f1810143647ad4d165dc05661490452df40d8971))
* refine UE version inference using README, topics, and plugin deps ([8b6f6b4](https://github.com/ScottKirvan/AwesomeUnreal/commit/8b6f6b44c8e33b599d9b2d0a366f9f5f61d7018e))
* support all UE EHostType variants in deriveModuleScope ([69bec9a](https://github.com/ScottKirvan/AwesomeUnreal/commit/69bec9a216bd69c47f90f430cfd28fd81b629160))

## Changelog
>[!NOTE]
> This file and it's version format is automatically 
> generated by [Please-Release](https://github.com/googleapis/release-please-action), 
> and adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
