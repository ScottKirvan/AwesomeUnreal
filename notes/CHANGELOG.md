# Changelog

## [0.1.0](https://github.com/ScottKirvan/AwesomeUnreal/compare/v0.0.0...v0.1.0) (2026-12-21)


### Features

* add app 404 page ([c27c081](https://github.com/ScottKirvan/AwesomeUnreal/commit/c27c081495536370adc0e0622e01608e4e621e84))
* add Fab-style expandable category tree in left sidebar ([c8505ab](https://github.com/ScottKirvan/AwesomeUnreal/commit/c8505ab8a65fb7c52ba29d95a31d08d93665a003))
* add red/yellow/green status dot and polling to Refresh Now ([131f987](https://github.com/ScottKirvan/AwesomeUnreal/commit/131f987a2470c42dddf7070696cc0d1352c2d984))
* add Sort modal with multi-key sorting and up/down direction ([5674a76](https://github.com/ScottKirvan/AwesomeUnreal/commit/5674a7601b27e7694c8bcfa4bfb37a40aafd8da3))
* add top bar nav (login/search/menu) and Fab-style left filter sidebar ([ab11077](https://github.com/ScottKirvan/AwesomeUnreal/commit/ab110776cfbf6306e2ffd99514274187b90255db))
* add UE Version sort option to Sort modal ([72a7a49](https://github.com/ScottKirvan/AwesomeUnreal/commit/72a7a49c0ba8c159690919c2e20c48bfa00cdfdb))
* add unclaimed GitHub author avatar chips and profile stubs ([00eb980](https://github.com/ScottKirvan/AwesomeUnreal/commit/00eb980f029f623a135ce48df8095403c14a3a65))
* enrich .uplugin metadata, GitHub topics, and FUNDING.yml sponsor links ([6ae3750](https://github.com/ScottKirvan/AwesomeUnreal/commit/6ae375036719def72de926e0a7a4e28fddc883a1))
* enrich repository social preview images and render card thumbnails ([3fc184e](https://github.com/ScottKirvan/AwesomeUnreal/commit/3fc184e99f34ea9dafe1d4fcf2d59ab2a9fde21d))
* fall back to GitHub GraphQL fundingLinks for sponsor buttons ([2697265](https://github.com/ScottKirvan/AwesomeUnreal/commit/26972657e21846ecee5cc35d4044f3da7b0395ec))
* hide archived repos by default via 'Show archived repos' toggle ([e6fbfdb](https://github.com/ScottKirvan/AwesomeUnreal/commit/e6fbfdb2f6b9fc86cbb5cd6ceace38e9d6eef59e))
* show profile avatar instead of text when logged in ([557fb7a](https://github.com/ScottKirvan/AwesomeUnreal/commit/557fb7a44d19bd79993cbd697872b78b31a847b1))
* wire PWA manifest link, service worker registration, and PNG icons ([dd925fa](https://github.com/ScottKirvan/AwesomeUnreal/commit/dd925fabdcea315ac287e2dd8af56d450ada633b))


### Bug Fixes

* fall back to {owner}/.github/HEAD/FUNDING.yml for sponsor links ([6f3737d](https://github.com/ScottKirvan/AwesomeUnreal/commit/6f3737d8787d6d9fb0c10a35644abc25e0c66d77))
* keep fresh repo data when only the GraphQL funding lookup fails ([#33](https://github.com/ScottKirvan/AwesomeUnreal/issues/33)) ([9c5efcc](https://github.com/ScottKirvan/AwesomeUnreal/commit/9c5efcca515f8ba5ae8204ee83bd52edf635e10a))
* keep stored admin PAT in localStorage on 401/403 ([58a61df](https://github.com/ScottKirvan/AwesomeUnreal/commit/58a61dff55e4be8d8510b63c4d25ae7282e122fa))
* let unknown URLs reach the 404 page instead of the home page ([f05fe5c](https://github.com/ScottKirvan/AwesomeUnreal/commit/f05fe5c1aa6a12b60ad41379a6924dbf05f23e07)), refs [#50](https://github.com/ScottKirvan/AwesomeUnreal/issues/50)
* make yaml a runtime dependency now that the enrich CLI reads workflow schedules ([70a1054](https://github.com/ScottKirvan/AwesomeUnreal/commit/70a1054f34bb1e6a7d0bdfce06fa6c9f5ae439d7))
* pass workflow_dispatch inputs to deploy script via env ([1d27ffe](https://github.com/ScottKirvan/AwesomeUnreal/commit/1d27ffe72ededd8ef60bfaec05395a44306b7e36)), refs [#34](https://github.com/ScottKirvan/AwesomeUnreal/issues/34)
* precache only the app shell and cache pages when they are opened ([691ffce](https://github.com/ScottKirvan/AwesomeUnreal/commit/691ffce92fba484ba1cb1bdb9fb9a9c6032cca64)), refs [#50](https://github.com/ScottKirvan/AwesomeUnreal/issues/50)
* precache real file paths so the service worker installs ([3b9bc3a](https://github.com/ScottKirvan/AwesomeUnreal/commit/3b9bc3a3b2cfa22b514df1bc198f819edebc6b6f)), refs [#50](https://github.com/ScottKirvan/AwesomeUnreal/issues/50)
* record enrichment failures instead of publishing placeholders ([#33](https://github.com/ScottKirvan/AwesomeUnreal/issues/33)) ([f743893](https://github.com/ScottKirvan/AwesomeUnreal/commit/f743893969b17ed2aee8495eda9fb89225fd3ed9))
* report service worker registration failures to the console ([e182ae3](https://github.com/ScottKirvan/AwesomeUnreal/commit/e182ae393369a52297c1c860110c36ee30df5793)), refs [#50](https://github.com/ScottKirvan/AwesomeUnreal/issues/50)
* resolve README filename case-insensitively from git tree ([4de0e16](https://github.com/ScottKirvan/AwesomeUnreal/commit/4de0e16674d8527af11d47719d759ce6557a0990))
* resync data-fork/.github mirror with the live Data Fork ([8c23abe](https://github.com/ScottKirvan/AwesomeUnreal/commit/8c23abe74df84974ebc8efdcd2257741ba4e2a64)), refs [#31](https://github.com/ScottKirvan/AwesomeUnreal/issues/31)
* show all UE version tags on homepage cards ([9f450b0](https://github.com/ScottKirvan/AwesomeUnreal/commit/9f450b03c245ebd92ac2d50b5362f9ce4286b7b4))
* size hand-started slice runs from the workflow schedule ([#41](https://github.com/ScottKirvan/AwesomeUnreal/issues/41)) ([02ad080](https://github.com/ScottKirvan/AwesomeUnreal/commit/02ad0800b0ff451d8fe4920730a77f67fe4a56ce))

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
