# ESS Publisher Control Center — Complete Master Documentation

> **Unified Reference (`D:\autopilot`):** Working Features & Operator Workflows, Current Live Connected Accounts/Games State, System Architecture, Console Navigation & Design System, Backend & Shared Policy Engine, Database Schema, Security & Cryptography, Google & Unity Cloud Integrations, Full API/SDK Reference, Unity 6 SDK Guide, Testing & Operations Runbook.

---

## Table of Contents

1. [Executive Overview & System Architecture](#1-executive-overview--system-architecture)
2. [Current Live Portfolio & Connected Integrations (Local DB State)](#2-current-live-portfolio--connected-integrations-local-db-state)
3. [Complete Working Features & Operator Guide (All 11 Modules)](#3-complete-working-features--operator-guide-all-11-modules)
4. [End-to-End Monetization & Publishing Workflows](#4-end-to-end-monetization--publishing-workflows)
5. [Monorepo Layout, Ports & UI Design System](#5-monorepo-layout-ports--ui-design-system)
6. [Backend Modules, Shared Policy Engine & RBAC Matrix](#6-backend-modules-shared-policy-engine--rbac-matrix)
7. [PostgreSQL Database Schema & Migrations (53 Models)](#7-postgresql-database-schema--migrations-53-models)
8. [Security, Cryptography & Financial/Anti-Cheat Integrity](#8-security-cryptography--financialanti-cheat-integrity)
9. [Complete REST & Unity SDK API Reference](#9-complete-rest--unity-sdk-api-reference)
10. [Unity 6 Shared SDK (`packages/ESS.PublisherSDK`) Integration Guide](#10-unity-6-shared-sdk-packagesesspublishersdk-integration-guide)
11. [Environment Variables & Key Generation](#11-environment-variables--key-generation)
12. [Local Setup, Automated Test Verification & Production Runbook](#12-local-setup-automated-test-verification--production-runbook)

---

## 1. Executive Overview & System Architecture

**ESS Publisher Control Center** is a centralized game-publishing, monetization, live-ops, player economy, safety, and store-release console built natively inside **ESS Super Admin** and **ESS Platform Core**. It manages every ESS game without duplicating game registries, wallets, or remote-configuration infrastructure.

```mermaid
flowchart LR
  UI["@ess/web (Next.js 16, :3100)"] -->|HttpOnly Session Cookie + HMAC CSRF| API["@ess/api (Fastify 5, :4100)"]
  Shared["@ess/shared (RBAC + Zod + Policy Engine)"] --> UI
  Shared --> API

  API -->|Prisma 7 @prisma/adapter-pg| PG["PostgreSQL 16 (:5440)"]
  API -->|ioredis + rate-limiter-flexible| Redis["Redis 7 (:6380)"]

  API -->|OAuth 2.0 PKCE + REST| Google["Google Cloud (AdMob, Reporting, GA4, Play)"]
  API -->|Basic Auth + Token Header| UnityCloud["Unity Cloud (Publisher v1 & Stats v1)"]

  UnitySDK["Unity 6 SDK (ESS.PublisherSDK)"] -->|X-ESS-SDK-Key + Offline Ed25519 Verify| API
```

### Core Architectural Guarantees
- **Single Authoritative Game Identity:** Every publisher extension (`PublisherGameProfile`, `GameAdPolicy`, `AdMobApp`, `UnityAdsApp`, `PlayAppLink`, `RemoteConfigVersion`) links via UUID foreign key to Platform Core `Game.id`.
- **Zero Fake Cloud IDs or Simulated Revenue:** Never fabricates Google/Unity IDs, mock earnings, or unverified metrics. `uniqueAdReach` explicitly reports `null` (`"Not available from connected data sources"`) unless verified externally.
- **No Cleartext Secrets Anywhere:** Google OAuth tokens and Unity Cloud keys are encrypted server-side via `AES-256-GCM`, never returned to React or logged in audit trails.
- **Offline-Resilient Signed Configs:** Remote configurations are signed server-side via Ed25519 so Unity 6 games verify integrity completely offline using only the embedded public key while blocking downgrade attacks.

---

## 2. Current Live Portfolio & Connected Integrations (Local DB State)

Verified snapshot in local PostgreSQL (`ess_publisher`) without exposing any credentials:

### 2.1 Connected External Cloud Accounts (`4 of 4 Connected` — Credential State vs. Effective Capabilities)

> **Important Distinction:** Saving valid OAuth or API credentials proves **connection health**, NOT unrestricted write capability or `100%` per-game telemetry coverage.

| Provider | Connected Account / Org | Credential & Capability Status | Synced Live Inventory & Current Gaps |
|---|---|---|---|
| **Google AdMob** | `emperorsmartsolutions@gmail.com` (`pub-9661048212416719`, `USD`) | `CONNECTED` (`admob.readonly` + `admob.monetization` OAuth scopes); **Write-Restricted (`LIMITED_403`)** awaiting Google write allowlist on `pub-9661048212416719` (Read/Report works; live `accounts.adUnits.create` returns `403` until allowlisted) | `20` AdMob apps (`11/11` games linked), `63` Ad Units (`100%` mapped), `417` daily reporting rows (`308` `NETWORK` + `109` `MEDIATION` across `7` games + `2` unlinked rows) |
| **Unity Ads (`Monetization v2`)** | Org `13470006790802` (`emperorsmartsolutions`) | `CONNECTED` (`hasManageCredentials: true`, `hasStatsApiKey: true`) via Service Account (`ESS Publisher Studio`) + Monetization Stats Key | `5/11` games linked (`6` synced Unity apps incl. unlinked `Smack Sprint` `800534697`), `18` `ACTIVE` placements, `1` stats row (`0` impressions/revenue) until builds serve live ads |
| **Google Play Console** | `karanmack5356@gmail.com` | `CONNECTED` (`androidpublisher` + `playdeveloperreporting`) | `11/11` Android game packages linked |
| **Google Analytics 4 (GA4)** | `jonthedon0706@gmail.com` | `CONNECTED` (`analytics.readonly`) | **`1/11` games linked** (`FLIPORA - Classic Card Game` -> Property `569932214`); **`3` audience rows** (`9` active users, `3` new users on `2026-12-15`) |

### 2.2 Registered ESS Games & Integration Completeness Matrix (`11` Active Games)

All `11` games are registered in Platform Core (`Game`) with `PublisherGameProfile`, `GameAdPolicy`, `PlayAppLink`, and initial `DRAFT` v1 `RemoteConfigVersion` rows. Exact per-game completeness and current operational gaps:

| Display Name | Package / Key | Play Link | AdMob Apps (`NETWORK` Rows) | Unity Ads (`Stats Rows`) | GA4 Property (`Rows`) | Remote Config | SDK Heartbeat |
|---|---|---|---|---|---|---|---|
| **Block Grid Zen** | `block-grid-zen` (`ANDROID`) | Linked (`1`) | `2` apps (`12` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **Brick Glide** | `brick-glide` (`ANDROID`) | Linked (`1`) | `3` apps (`36` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **Carrom Clash** | `carrom-clash` (`CROSS_PLATFORM`) | Linked (`1`) | `3` apps (`124` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **Chess Arena** | `chess-arena` (`ANDROID`) | Linked (`1`) | `3` apps (`0` rows) | Linked (`800531408` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **FLIPORA - Classic Card Game** | `flipora-classic-card-game` (`ANDROID`) | Linked (`1`) | `1` app (`0` rows) | Linked (`800531290` / `0`) | `569932214` (`0` rows) | `DRAFT` (`0` published) | None (`0`) |
| **InkClash: Nonogram Duel** | `inkclash-nonogram-duel` (`ANDROID`) | Linked (`1`) | `2` apps (`30` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **Neon Ball Runner 3D** | `neon-ball-runner-3d` (`ANDROID`) | Linked (`1`) | `1` app (`7` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **Obsidrop: Tower Smash 3D** | `obsidrop-tower-smash-3d` (`ANDROID`) | Linked (`1`) | `2` apps (`0` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **Saving Challenge** | `saving-challenge` (`ANDROID`) | Linked (`1`) | `1` app (`80` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **Tic Tac Toe** | `tic-tac-toe` (`ANDROID`) | Linked (`1`) | `1` app (`0` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |
| **Twist & Timber** | `twist-and-timber` (`ANDROID`) | Linked (`1`) | `1` app (`0` rows) | Missing (`0` / `0`) | Missing (`0`) | `DRAFT` (`0` published) | None (`0`) |

**Portfolio Gap Summary:** `11/11` Play linked · `11/11` AdMob mapped (`7` games with `NETWORK` rows; write `LIMITED_403`) · `5/11` Unity Ads linked (`0` non-zero stats rows) · `1/11` GA4 linked (`3` audience rows for Flipora) · `0/11` published remote configs (`11` in `DRAFT`) · `0/11` live Unity SDK heartbeats/ACKs.

---

## 3. Complete Working Features & Operator Guide (All 11 Modules)

### Module 1 — Dashboard (`/super-admin/publisher`)
- **Greeting Hero & Status Summary:** Personalized greeting with overlapping colorful game tiles and direct call-to-action to manage registered games.
- **Emergency Kill-Switch Alert Banner:** Automatically displays a high-visibility alert banner across the top whenever `GlobalAdPolicy.killSwitchActive` is enabled.
- **4-Column Interactive KPI Strip & Business Overview:** Clickable KPIs showing Total Registered Games, Connected Cloud Providers, Pending Config/Release Approvals, and Today’s Combined Estimated Revenue (`AdMob NETWORK` + `Unity Ads` USD with mediation deduplication protection), paired with a date-filterable **Portfolio Revenue Trend Chart** (`Today`..`Custom`), GA4 users / Game telemetry downloads, and a **Portfolio Integration Coverage** breakdown (`11` games).
- **Auto-Discovered Games Table:** Lists newest Platform Core games with platform, active status badge, integration health badge, and relative SDK heartbeat time; clicks straight into individual game pages.
- **Integration Readiness Ring (`4 of 4 connected`):** Visual SVG circular progress ring + individual status badges for `Google AdMob API`, `Unity Ads Monetization v2`, `Google Play Developer API`, and `Google Analytics 4 (GA4)`.
- **Recent Activity Timeline:** Shows latest `AuditLog` actions (with quick jump to full Audit Logs) color-coded green for success and coral red for failed/denied attempts.

### Module 2 — All Games & 5-Tab Game Details (`/super-admin/publisher/games` & `/[gameId]`)
- **Games Directory (`/super-admin/publisher/games`):**
  - **Portfolio Comparison Highlights & Diagnostic Chips:** Highlights top earning game, top eCPM game, most downloaded game, and quick diagnostic filters (`Missing Unity/GA4`, `Config Still Draft`, `High Impr / Low eCPM`, `Declining Revenue`), plus per-game `7`-step Readiness Checklists and a **`Fix Integration` Drawer** linking directly to each missing integration.
  - Search by display name, `gameKey`, or package/bundle ID; filter by platform (`ANDROID`, `IOS`, `WEBGL`, `WINDOWS`, `CROSS_PLATFORM`) and status (`ACTIVE`, `PAUSED`, `ARCHIVED`, `DISABLED`); server-side paginated.
  - **`+ Register ESS game` Slide-Over Drawer:** Creates a new Core `Game` inside an ACID transaction, auto-provisions its `PublisherGameProfile`, clamps default `MEDIUM` `GameAdPolicy`, creates Config `v1` (`DRAFT`), and opens a **one-time SDK Key modal** showing the generated `ess_sdk_*` key once (stored only as a SHA-256 hash server-side).
- **Game Details (`/super-admin/publisher/games/[gameId]`) — 5 Tabs:**
  1. **Overview:** View game metadata, Core ID, package/bundle ID, integration readiness, Unity version, config ACK version, and safely update operational status (`ACTIVE`, `PAUSED`, `ARCHIVED`, `DISABLED` — never deletes analytics).
  2. **Monetization:** View linked AdMob apps, placements (`BANNER`, `INTERSTITIAL`, `REWARDED`, etc.), Ad Unit mappings, effective resolved ad policy summary, and quick link to Ad Controls.
  3. **Analytics:** Game-scoped AdMob revenue, impressions, requests, match/show rate, CTR, eCPM, Country & Format breakdowns, plus linked GA4 active/new user stats with date preset filters (`today`, `yesterday`, `last_7_days`, `last_30_days`, `this_month`, `last_month`, `custom`).
  4. **Configuration:**
     - **Zero-Upload Remote Live-Ops Form:** Update `maintenanceMode`, `maintenanceMessage`, `coinMultiplier`, `botWaitSeconds`, `minSupportedVersion`, `forceUpdateUrl`, and `inGameAnnouncement` without rebuilding an APK/AAB.
     - **Remote Config Pipeline, JSON Diff & Adoption:** Inspect version JSON payloads with key-level **JSON Diff (`Added`, `Changed`, `Removed`)** against live Published or previous versions, monitor **Device Rollout Adoption (`X%` distinct devices)** and per-version ACK breakdown, create snapshots (`Create Draft`), submit for approval (`Submit Approval`), approve/reject (`Approval Queue`), sign with **Ed25519** & publish live (`Publish`), and rollback safely (generates a new incremented version number).
     - Copy active Ed25519 public verification key for Unity `EssSdkOptions`.
  5. **Activity & Health:** View device configuration acknowledgements (`APPLIED`, `REJECTED_SIGNATURE`, `REJECTED_SCHEMA`, `OFFLINE_CACHE`) and game-scoped audit trail.

### Module 3 — Live Tables & Pods (`/super-admin/publisher/live-ops/tables`)
- **Real-Time Multiplayer Infrastructure Visibility:** Summarizes online players, active/waiting tables, healthy vs unresponsive server pods (`GameServerPod` synced via SDK `/pods/heartbeat` and `/tables/sync`).
- **Pod Management:** Filter pods by game or status (`HEALTHY`, `DEGRADED`, `UNRESPONSIVE`, `DRAINING`, `OFFLINE`) and switch operational state cleanly (`PATCH /api/v1/publisher/live-ops/pods/:podId/status`) when draining/restarting game servers.
- **Paginated Live Tables Table:** Search active table rooms by `tableKey` / `modeKey`, player occupancy (`playerCount/maxPlayers`), region, and last update.

### Module 4 — Google AdMob Studio (`/super-admin/publisher/admob`)
6-tab in-dashboard AdMob console powered by official Google AdMob REST APIs:
1. **Account:** Connect Google AdMob accounts via PKCE OAuth (`READ_ONLY` or `MONETIZATION` scope tier), inspect Publisher ID (`pub-*`), currency, reporting timezone, granted scopes, token health, verify connection, re-authorize, or disconnect cleanly.
2. **Applications:** Lists all real AdMob apps from Google (`ca-app-pub-*` App IDs, platform, approval state, unit counts), supports creating real AdMob apps where authorized (`POST /admob/apps`), and lets admins map/unmap any AdMob app to an ESS `Game`.
3. **Create Ad Unit (`Ad Unit Studio`):** Dynamic format-specific creation form (`BANNER`, `INTERSTITIAL`, `REWARDED`, `REWARDED_INTERSTITIAL`, `NATIVE`, `APP_OPEN`), media types (`RICH_MEDIA`, `VIDEO`), conditional Reward Item & Amount, ESS Game & Placement Key assignment, and internal notes.
   - Submits idempotently to `accounts.adUnits.create`, stores returned real Google `adUnitId`, creates/maps the ESS `AdPlacement` + `AdPlacementMapping`, and generates a `DRAFT` Remote Config.
   - If the Google account lacks allowlisted write access (`HTTP 403`), displays `LIMITED_403` with guidance and creates **zero** fake units.
4. **Ad Unit Inventory:** Searchable/filterable inventory table with **Diagnostic & Write-Permission Strip** (`Unmapped`, `Zero Impressions 30d`, `Active Delivery`, `LIMITED_403` health) and unit filter chips (`All`, `Unmapped`, `Zero Impressions 30d`, `Active Delivery`, `Unmapped or Zero Impr`, `Mapped Only`), Display Name, real Google Ad Unit ID (1-click Copy), ESS Game, Placement Key, Format & Config/Runtime status, 30d impressions & revenue, and actions (View Details modal, Edit Mapping, Stage Draft, Publish, Disable/Enable ESS Placement). Explicitly marks Google remote rename/edit/delete as unavailable on AdMob API while preserving `LIMITED_403` write status across syncs.
5. **Mediation:** Syncs and displays Google AdMob mediation groups and ad sources, supporting group creation & ad-unit mapping where write-authorized.
6. **Synchronization:** One-click full AdMob inventory sync + recent `SyncJobRun` job log showing rows processed, duration (`ms`), error codes, and timings.

### Module 5 — Unity Ads Studio (`/super-admin/publisher/unity-ads`)
5-tab in-dashboard Unity Ads (`Monetization v2`) hub powered by Unity Publisher Public API v1 and Monetization Statistics API:
1. **Organization & Credentials:**
   - `+ Connect Unity Org` / `Update Org Keys` slide-over drawer accepts Unity Organization Core ID (`e.g. 13470006790802`), Organization Name, Service Account `Key ID` + `Secret Key` (show/hide toggle), and `Monetization Stats API Key` (show/hide toggle).
   - Verifies credentials live against Unity Cloud before saving `CONNECTED`, stores credentials AES-256-GCM encrypted with per-org AAD, immediately syncs inventory/stats, displays masked key previews only (`keyIdMasked`), and supports partial key updates or clean `Disconnect` (preserves apps, placements, and stats).
2. **Apps & Game IDs:**
   - Displays all discovered Unity applications (`unityGameId` with 1-click Copy, platform, store & `storeId` package name, placements count, current `testMode`).
   - Auto-matches Unity `storeId` to ESS `Game.packageName`/`bundleId` during sync, plus inline dropdown for manual ESS game mapping (`PATCH .../map-game`).
   - Toggle live Unity `Test Mode` (`Force Test` -> `forceAll` vs `Live (Force Off)` -> `forceOff`) per app, or launch `+ Create Unity App` drawer (`POST .../apps` with optional `COPPA` and non-mutating `Dry-run` checkbox).
3. **Placements Studio & Assessment:**
   - **Portfolio Unity Integration Assessment Strip:** Tracks linked vs unlinked ESS games, active vs archived placements, placements with live 30d stats vs zero-delivery placements, and quick filter chips (`Zero Delivery 30d`, `Has Stats`, `Unlinked to Game`, `ESS Config Draft Only`).
   - **Create Real Unity Ads Placement Form:** Choose synced Unity App, Placement Name, Format (`rewarded`, `interstitial`, `banner`, `rewarded_offers`), and `Banner Refresh (10-120s)` when `banner` is chosen. Supports both **`Dry-Run`** (validates via Unity API `?dryrun=true` without saving anything) and **`Create Placement`** (idempotent live creation).
   - Filter synced placements by search query, format, status (`ACTIVE`, `PAUSED`, `ARCHIVED`), or assessment state; copy placement keys in 1 click; inspect 30d requests/starts/revenue & ESS Config readiness; **`Archive`** (`DELETE`) or **`Restore`** (`PATCH .../restore`) placements directly in Unity Cloud.
4. **Revenue & Stats:**
   - Filter by Start Date, End Date, and ESS Game, trigger on-demand **`Sync Stats API`**, and inspect 6 KPI tiles (`Revenue`, `Ad Requests`, `Impressions (Starts)`, `Completed Views`, `Fill Rate`, `eCPM`) + **`Revenue by Game`** and **`Revenue by Placement`** breakdown tables (or accurate empty-state confirmation when Stats Key is connected & 0 impressions exist yet).
5. **Test Devices & Sync:** Displays Unity Cloud registered organization QA test devices (`advertisingId`, platform) and complete `UnityAdsSyncRun` job history with execution duration (`ms`) and error detail.

### Module 6 — Ad Controls & Kill Switch (`/super-admin/publisher/ad-controls`)
4-tab central ad delivery governor enforcing `resolveEffectiveAdPolicy`:
1. **Global Controls:** Master ESS-managed ads toggle, globally allowed ad formats, hard ceilings (`maxAdsPerSession`, `minCooldownSeconds`, `minGameplayIntervalRounds`), blocked ISO-2 countries, UMP consent requirement, child-directed default, and premium-user ad exclusion. Global hard rules can never be weakened by game overrides.
2. **Game Controls:** Select any game to customize ads enablement, allowed formats, country allow/block lists, consent, premium exclusion, custom rules (`rewardedDailyCap`, `rewardedCooldownSeconds`, `requireServerSideVerification`, `allowRewardedWhenInterstitialsDisabled`), and individual `AdPlacement` cooldowns/caps. Gameplay banners remain permanently locked `OFF`. Every save computes clamping warnings and auto-generates a `DRAFT` Remote Config.
3. **Ad Intensity:** Quick preset switcher (`LOW`: 5 rounds / 240s / 2 cap; `MEDIUM`: 3 rounds / 120s / 5 cap; `HIGH`: 2 rounds / 90s / 6 cap; `CUSTOM`) across games respecting global ceilings.
4. **Kill Switch:** Audited immediate suspension (`ACTIVATE` / `DEACTIVATE`) scoped across `GLOBAL` (all games), `GAME`, `FORMAT`, `PLACEMENT`, or `COUNTRY` with mandatory reason and emergency publish propagation, backed by an immutable `KillSwitchEvent` ledger (notes offline devices keep LKG until reconnection).

### Module 7 — Revenue & Analytics (`/super-admin/publisher/analytics`)
9-tab analytics & BI center with shared persistent filters (`Date Preset`, `Custom Dates`, `Game`, `Platform`, `Ad Format`, `Country`, `Currency`) and export tools:
1. **Overview:** Multi-currency AdMob revenue KPIs (Today, Yesterday, Last 7 Days, Last 30 Days, This Month), Ad Requests, Matched Requests, Impressions, Match Rate %, Show Rate %, eCPM, Clicks, CTR %, GA4 Active/New Users, honest Reach note, and on-demand **`Sync Analytics`** trigger.
2. **All Games:** Sortable, searchable, paginated cross-game performance matrix (clicks straight into individual game analytics).
3. **Network Comparison:** Side-by-side Google AdMob (`NETWORK`) vs Unity Ads (`Direct v2`) scorecards keeping `AdMob Impressions` separate from `Unity Starts`, per-game & per-format split matrices, explicit AdMob Mediation overlap warnings, and persistent daily `RevenueReconciliation` snapshots (`Save Reconciliation Snapshot`).
4. **Cohort & ARPDAU:** Computes matched-day ARPDAU (`(AdMob Network USD + Unity Direct USD) / activeUserDays` on synced GA4/telemetry active days), ad engagements per DAU, New User share, per-game ARPDAU breakdowns, and country cohorts while keeping deduplicated WAU/MAU & `D1/D7/D30` retention strictly marked `Unavailable` unless cohort telemetry arrives.
5. **Scheduled Reports:** Create, pause/resume, delete, and manually execute (`Run Now`) recurring `DAILY` / `WEEKLY` / `MONTHLY` CSV or JSON report snapshots backed by `ScheduledReport` & `ScheduledReportRun` with persistent downloadable snapshot archives.
6. **Revenue:** Multi-dimensional AdMob breakdowns by Daily trend, Country, Ad Format, Ad Unit, and Ad Source.
7. **Audience & Reach:** Per-game GA4 Property ID linking (`PUT /ga4-property`) and synced GA4 audience counts without synthetic reach estimation.
8. **Traffic & Downloads:** Live downloads/installs, matches played, ads watched, peak active players, and social login counts (`GOOGLE`, `APPLE`, `FACEBOOK`, `PHONE`, `GUEST`, `CUSTOM`) ingested from SDK telemetry.
9. **Recurring MRR & VIP:** Active VIP subscribers, Monthly Recurring Revenue (`mrrMinorUnits`), and annualized ARR grouped by currency across subscription plans.
- **Export Center:** Safe server-generated CSV (spreadsheet formula neutralization applied to `=`, `+`, `-`, `@`, `\t`, `\r`) and JSON exports across `games`, `daily`, `countries`, `formats`, `ad_units`, or `ad_sources`.

### Module 8 — Players & Wallet (`/super-admin/publisher/players`)
- **Players 360°:** Search by player ID, display name, game, or login provider; view level, trophies, ranking, app version, country, mute/shadow-mute state, active ban count, and virtual balances (`COINS`, `GEMS`, `GOLDEN_KEYS`).
- **Player Detail & Audited Adjustment Drawer:** Inspect complete individual ledger history and credit/deduct currencies (`ADMIN_GRANT`, `ADMIN_DEDUCT`, `REVERSAL`, etc.) with mandatory reason, unique idempotency key, ACID transaction locking (`SELECT ... FOR UPDATE`), and negative-balance rejection.
- **Wallet & Ledger Tab:** Full filterable, paginated financial transaction audit log across all games and transaction types (`MATCH_REWARD`, `AD_REWARD`, `IAP_PURCHASE`, `DAILY_STREAK`, `CHEST_OPEN`, etc.).

### Module 9 — Safety & Moderation (`/super-admin/publisher/safety`)
- **Anti-Cheat & Bans Tab:** Issue and revoke bans scoped by `PLAYER`, `DEVICE_HASH`, or `IP_HASH` with optional expiration (`expiresAt`) and reason; raw device IDs and IPs are hashed via SHA-256 (`targetValueHash`) with masked preview labels (`targetDisplayMasked`) only. Supports instant game login checks via SDK `POST /bans/check`.
- **Chat Moderation Tab:** Filter pending/resolved chat/audio reports submitted via SDK (`POST /moderation/report`), inspect surrounding `chatContextJson` message history around the reported message, and resolve with `WARN`, `MUTE` (timed duration), `SHADOW_MUTE`, `BAN`, or `DISMISS`.

### Module 10 — Google Play & Releases (`/super-admin/publisher/google-play`)
7-tab Google Play operations & store compliance hub:
1. **Portfolio & Pipeline (`PlayTrackSnapshot` + 6-Step Release Pipeline):** Unified all-games track matrix displaying synced `internal`, `alpha`, `beta`, and `production` versions (`latestVersionCode`, rollout %), listing completeness, unanswered review counts, latest crash/ANR rates, Pre-AAB Gate status, batch **`Sync All Play Apps`**, and an interactive 6-step sequential Release Pipeline (`Select Game` -> `Track & Build` -> `Pre-AAB Gate` -> `Play Draft` -> `Approvals` -> `Commit & Monitor`).
2. **Applications:** Connect Google Play OAuth account (`androidpublisher`, `playdeveloperreporting`) and link Android games (`packageName`), view synced Play store listing titles/languages, and trigger per-app sync.
3. **Releases:** Create and validate release drafts across `internal`, `alpha`, `beta`, and `production` tracks (`versionCode`, `versionName`, multi-language release notes). `production` commits enforce `409 APPROVAL_REQUIRED` until approved inside **Settings -> Approvals**.
4. **Pre-AAB Release Gates (`Evaluate Gate`):** Evaluates and records pre-store readiness gates checking package/aab size bounds (`max 200 MB` warning/block rules), game registry state, AdMob/policy/config completeness, and signing readiness (`PASSED`, `WARNING`, `BLOCKED`, `FAILED`) with optional authorized override audit log.
5. **Reviews:** Filter Play Store user reviews by star rating (1–5) and post official developer replies directly via Play API (`POST .../reviews/:reviewId/reply`).
6. **Purchases & Subscriptions:** Inspect synced In-App Products / voided purchases and verify Android purchase tokens server-side (`POST .../purchases/verify`).
7. **Android Vitals:** View daily crash rates, user-perceived crash rates, ANR rates, and user-perceived ANR rates segmented by device model, API level, and country.

### Module 11 — Settings, Audit, Smart Alerts & Security (`/super-admin/settings`)
6-tab governance & monitoring console plus the **Header Notification Bell** across every Super Admin screen:
1. **Roles:** Inspect system RBAC roles (`SUPER_ADMIN`, `PUBLISHER_ADMIN`, `MONETIZATION_MANAGER`, `RELEASE_MANAGER`, `ANALYST`, `VIEWER`), assigned user counts, and all 37 granular permissions.
2. **Approvals:** Shared Approval Queue reviewing sensitive `REMOTE_CONFIG_PUBLISH` and `PLAY_RELEASE_EDIT` requests (`Approve` / `Reject` with mandatory review notes) with Dual-Operator self-approval enforcement status indicators.
3. **Audit Logs:** Immutable activity feed filterable by action name and status (`SUCCESS`, `DENIED`, `FAILED`).
4. **System Health & Sync Reliability (`/super-admin/settings?tab=health`):** Live PostgreSQL & Redis ping latencies (`ms`), Google/Unity connection counts, plus the **Cloud Integration Sync Reliability & Retry Center** displaying per-provider last attempt, last success, duration (`ms`), consecutive/24h failures, capability notes, manual **`Retry Sync`** triggers, and filterable recent sync logs.
5. **Smart Alerts & Rules (`/super-admin/settings?tab=alerts` & Top-Bar Notification Bell):** Configurable threshold rules (`AlertRule`) and deduplicated notification inbox (`NotificationEvent` with `ACTIVE`/`ACKNOWLEDGED`/`RESOLVED`, severity filters, auto-resolution, and deep inspection links) monitoring AdMob OAuth disconnects, Unity/Play sync failures, delayed syncs, stale SDK heartbeats, config ACK rejections, Play Vitals crash/ANR spikes, and portfolio revenue drops.
6. **Security & MFA (`/super-admin/settings?tab=security`):** Opt-in personal TOTP Authenticator 2-Step Verification enrollment (`otpauth://` URI + manual Base32 setup key + 8 single-use recovery codes + disable flow) and organization **Dual-Operator Approval Governance** (`AUTO_WHEN_MULTI_ADMIN`, `ALWAYS_ENFORCE`, `DISABLED`, `requireAdminMfa`).

---

## 4. End-to-End Monetization & Publishing Workflows

### Workflow A — AdMob Ad Unit -> Remote Config -> Unity 6 Live Delivery
1. Connect Google AdMob via **AdMob Studio -> Account** (`Authorize Full Monetization` when allowlisted for writes).
2. Sync AdMob accounts & apps (auto-maps by store ID) or map manually in **Applications**.
3. Create an Ad Unit in **Create Ad Unit** (or map an existing unit in **Ad Unit Inventory**) -> ESS persists real Google `adUnitId`, maps `AdPlacementMapping`, and generates a `DRAFT` `RemoteConfigVersion`.
4. Adjust cooldowns, frequency caps, and gameplay banner lock in **Ad Controls**.
5. Open **Game Details -> Configuration** -> review **Pre-Publish Safety Checks** -> `Submit Approval` -> approve in **Settings -> Approvals** -> **`Publish`** (signs JSON with Ed25519).
6. Unity 6 build initializes `EssPublisherSdk.InitializeAsync()`, verifies the Ed25519 signature, receives the published unit IDs/caps without an APK update, and reports `/config/ack`.

### Workflow B — Connecting Unity Ads (`Monetization v2`) & Managing Placements
1. Create a scoped Service Account (`Ads Publisher Automation`, `Ads Publisher Test Devices Automation`) and Monetization Stats API Key in Unity Cloud (`cloud.unity.com`).
2. Open **Unity Ads Studio -> Organization & Credentials** -> **`+ Connect Unity Org`** -> enter Org Core ID, Key ID, Secret Key, and Stats Key -> **`Verify & Save`**.
3. ESS verifies credentials live against Unity Cloud, stores keys encrypted AES-256-GCM, syncs apps (`unityGameId` e.g. `800531408`, `800531290`), auto-links matching ESS games (`com.emperorsmartsolutions.com`, `com.aviralshukla.flipora`), syncs placements, and pulls Stats API daily metrics.
4. Use **Placements Studio** to test **`Dry-Run`** payloads, create live placements, or archive/restore placements directly inside Unity Cloud.

---

## 5. Monorepo Layout, Ports & UI Design System

### 5.1 Workspace Structure (`pnpm@12.11.2`, `Node >= 22`)

| Workspace / File | Purpose | Local Endpoint |
|---|---|---|
| `packages/shared` (`@ess/shared`) | Permissions, enums, Zod schemas, `resolveEffectiveAdPolicy` | Library package |
| `apps/api` (`@ess/api`) | Fastify 5 API, Prisma 7 (`@prisma/adapter-pg`), Redis (`requirepass`), `BackgroundSchedulerService` & rate limits | `http://127.0.0.1:4100` |
| `apps/web` (`@ess/web`) | Next.js 16 App Router executive UI (`Bricolage Grotesque`, `DM Sans`, `JetBrains Mono`) | `http://127.0.0.1:3100` |
| `packages/ESS.PublisherSDK` | Unity 6 (`6000.3.x`) UPM SDK + `.NET 10` NUnit harness | Game runtime |
| `docker-compose.yml` | Isolated `postgres:16-alpine` & `redis:7-alpine` | `127.0.0.1:5440` / `:6380` |
| `scripts/generate-remote-config-keys.mjs` | Generates local Ed25519 PKCS8/SPKI PEMs into `.env` | CLI tool |

### 5.2 UI Design Tokens (`apps/web/src/app/globals.css`)

| Token | Light Mode (`:root`) | Dark Mode (`[data-theme="dark"]`) | Usage |
|---|---|---|---|
| `--canvas` | `#e8eefb` | `#0a0f1f` | Outer shell backdrop |
| `--surface` | `#ffffff` | `#121a31` | Floating sidebar (`264px`), topbar pill, cards, drawers, modals |
| `--soft` | `#f3f6fd` | `#18213d` | Input backgrounds, nested rows, user footer card |
| `--line` | `#dfe6f5` | `#26325a` | Table dividers, KPI splitters, timeline track |
| `--ink` | `#0e1730` | `#eaf0ff` | Primary headings & copy |
| `--muted` | `#5d6a85` | `#9aa8cc` | Secondary metadata & section labels |
| `--blue` | `#2f5bff` | `#6c8cff` | Primary CTAs, active nav pill, greeting hero, progress ring |
| `--sun` | `#ffb938` | `#ffb938` | Admin avatar circle, warning badges, accent tile |
| `--mint` | `#0fa874` | `#3ddca0` | Healthy / connected / active pills |
| `--coral` | `#f0523c` | `#ff8a78` | Errors, kill switch alerts, failed/denied events |
| `--violet` | `#7a4dff` | `#7a4dff` | Accent game tile |

---

## 6. Backend Modules, Shared Policy Engine & RBAC Matrix

### 6.1 Policy Ceiling Rules (`resolveEffectiveAdPolicy`)
Located in `packages/shared/src/policy.ts`:
- Global `adsEnabled = false` or `killSwitchActive = true` immediately suspends all games.
- `sessionCap = Math.min(globalPolicy.maxAdsPerSession, gamePolicy.sessionCap)`.
- `cooldownSeconds = Math.max(globalPolicy.minCooldownSeconds, gamePolicy.cooldownSeconds)`.
- `interstitialIntervalRounds = Math.max(globalPolicy.minGameplayIntervalRounds, gamePolicy.interstitialIntervalRounds)`.
- Formats are intersected with `globalPolicy.enabledFormats` and stripped of `killedFormats`.
- Consent, child-directed flags, premium exclusions, and blocked countries merge conservatively.

### 6.2 RBAC System Roles (`6` Roles Across `37` Granular Permissions)
Defined in `packages/shared/src/permissions.ts` (`PERMISSIONS` + `SYSTEM_ROLES`) and seeded idempotently via `apps/api/prisma/seed.ts` across `17` Fastify API route modules (`apps/api/src/**/*.routes.ts`):
- `SUPER_ADMIN`: All 37 permissions across Core, Overview, Games, AdMob, Unity Ads, Ad Policies, Remote Config, Analytics, Play Console, Live-Ops, Players, Safety, Releases, Alerts, Approvals, Audit, Roles.
- `PUBLISHER_ADMIN`: 36 permissions (all permissions except `publisher.roles.manage`).
- `MONETIZATION_MANAGER`: 16 permissions (Core/Publisher Games read, AdMob read/create units/mediation, Unity Ads read/manage, Ad policies read/manage, Remote Config read, Analytics read/export, Live-Ops read, Players read, Alerts read).
- `RELEASE_MANAGER`: 10 permissions (Core/Publisher Games read, Remote Config read, Google Play read/review reply/release manage, Pre-AAB Release Gates, Live-Ops read, Alerts read).
- `ANALYST`: 11 permissions (Core/Publisher Games read, AdMob read, Unity Ads read, Analytics read/export, Play read, Live-Ops read, Players read, Alerts read).
- `VIEWER`: 10 permissions (Read-only access across overview, games, Unity Ads read, policies, remote config, analytics, live-ops, safety, alerts).

---

## 7. PostgreSQL Database Schema & Migrations (53 Models)

Defined in `apps/api/prisma/schema.prisma`. Forward-only migrations in `apps/api/prisma/migrations/`:
1. `20261214115339_init_phase1`
2. `20261214123043_add_idempotency_record`
3. `20261214124915_add_kill_switch_events`
4. `20261215082649_add_liveops_players_safety_gates`
5. `20261215093726_add_admob_unit_audit_fields`
6. `20261215113131_add_unity_ads_integration`
7. `20261216065417_add_phase3_play_tracks_alerts_reconciliation`
8. `20261216074815_add_phase4_cohorts_reports_mfa`
9. `20261216083932_add_game_icon_url`

| Domain | Models (`53` Total) |
|---|---|
| **Identity, MFA & Governance** | `User`, `Role`, `Permission`, `RolePermission`, `UserRole`, `UserSession`, `GovernancePolicy` |
| **Game Registry & Policies** | `Game`, `PublisherGameProfile`, `GlobalAdPolicy`, `GameAdPolicy`, `KillSwitchEvent`, `AdPlacement`, `AdPlacementMapping` |
| **Remote Config & Workflow** | `RemoteConfigVersion`, `DeviceConfigAck`, `ApprovalRequest`, `IdempotencyRecord` |
| **Google AdMob, GA4, Cohorts & Reports** | `GoogleConnection`, `AdMobAccount`, `AdMobApp`, `AdMobAdUnit`, `MediationGroup`, `AdMobDailyMetric`, `AudienceDailyMetric`, `RewardTransaction`, `RevenueReconciliation`, `ScheduledReport`, `ScheduledReportRun` |
| **Unity Ads (`Monetization v2`)** | `UnityAdsConnection`, `UnityAdsApp`, `UnityAdsPlacement`, `UnityAdsDailyMetric`, `UnityAdsSyncRun` |
| **Google Play & Release Gates** | `PlayAppLink`, `PlayTrackSnapshot`, `PlayReleaseEdit`, `PlayReview`, `PlayVitalsDaily`, `PreAabReleaseGate` |
| **Live-Ops, Wallets & Safety** | `GameServerPod`, `LiveTableSession`, `GameMatchStatDaily`, `SubscriptionPlanMetric`, `PlayerProfile`, `PlayerWallet`, `WalletLedgerEntry`, `BanRecord`, `ChatModerationReport` |
| **Observability & Alerts** | `SyncJobRun`, `AuditLog`, `AlertRule`, `NotificationEvent` |

---

## 8. Security, Cryptography & Financial/Anti-Cheat Integrity

- **Auth, Opt-In TOTP MFA & Dual-Operator Governance:** `Argon2id` password hashing; opaque session tokens stored as SHA-256 hashes (`UserSession.tokenHash`) on `HttpOnly`, `SameSite=Lax` cookies with Redis sliding idle timeout (`SESSION_IDLE_TIMEOUT_MINUTES`) and `MAX_ACTIVE_SESSIONS_PER_USER` eviction; 7-bucket Redis-backed rate limiting (`login`, `mfa` per-user, `publicAuth`, `sdk`, `ssv`, `apiMutation`, `apiRead`); HMAC-signed double-submit CSRF protection (`x-csrf-token` vs `ess_pub_csrf`). Administrators can enroll RFC 6238 TOTP MFA (`AES-256-GCM` encrypted secret with per-user AAD + 8 single-use SHA-256 recovery codes), triggering a rate-limited single-use `jti` `/api/v1/auth/login/mfa` challenge before issuing any session cookie. `GovernancePolicy` enforces Dual-Operator approval separation (`403 SELF_APPROVAL_BLOCKED`) whenever `>= 2` active approvers exist or strict mode is active, and when `requireAdminMfa` is enabled blocks non-MFA approvals, config publishes, and production Play commits (`403 MFA_REQUIRED_BY_GOVERNANCE`).
- **Browser Headers, Timeouts, OAuth Session Binding & Strict SDK Auth:** `@ess/web` sends `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy`. `/api/v1/sdk/*` verifies active game status (`403 GAME_INACTIVE` if non-`ACTIVE`) and emits uniform `401` on bad/unknown game keys to prevent enumeration. Unity SDK (`EssSdkOptions.Validate`) rejects non-loopback `http://` URLs unless explicitly overridden. Google OAuth callbacks reject cross-operator session mismatches (`OAUTH_ACTOR_MISMATCH`), and external Google/Unity requests enforce `AbortSignal.timeout`.
- **Envelope Secret Encryption, Key Rotation & Encrypted Backups:** Google OAuth tokens and Unity Cloud API keys encrypt at rest via `AES-256-GCM` (`ENCRYPTION_MASTER_KEY` + version tag + context AAD + optional `ENCRYPTION_PREVIOUS_MASTER_KEY` rotation fallback) in `core/secrets/crypto.service.ts`, supported by `scripts/rotate-encryption-key.mjs`, `scripts/backup-encrypted.mjs`, and `pnpm security:check`. Plaintext credentials never return in HTTP payloads, audit logs, or Pino HTTP logs.
- **Ed25519 Signed Remote Configs:** Canonical JSON bundles are signed server-side (`REMOTE_CONFIG_PRIVATE_KEY_PEM`) and verified offline on device using only the public key. Downgrades and expired configs are rejected.
- **Reward & Wallet Double-Spend Prevention:** AdMob SSV validates Google ECDSA signatures against live Google verifier public keys and stores unique `RewardTransaction.idempotencyKey`. `WalletLedgerEntry` mutations run inside `$transaction` with ordered `SELECT ... FOR UPDATE` row locks, non-negative balance invariants, and unique `idempotencyKey`.
- **Privacy & CSV Hygiene:** Bans store `SHA-256` hashes only (`targetValueHash`) + masked display labels. CSV analytics exports escape formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).

---

## 9. Complete REST & Unity SDK API Reference

**Base URL (local):** `http://127.0.0.1:4100`
- Admin routes (`/api/v1/games/*`, `/api/v1/publisher/*`): Cookie session + RBAC permission + CSRF header on mutations.
- SDK routes (`/api/v1/sdk/games/:gameKey/*`): `X-ESS-SDK-Key` header verified by SHA-256 hash.

### Auth & Health
| Method | Path | Auth / Permission | Summary |
|---|---|---|---|
| `GET` | `/health` | Public | Server, PostgreSQL & Redis health checks |
| `GET` | `/api/v1/auth/csrf` | Public | Issue signed CSRF cookie & token |
| `POST` | `/api/v1/auth/login` | Public + CSRF | Authenticate session via Argon2id (returns `mfaRequired` challenge when MFA is enabled) |
| `POST` | `/api/v1/auth/login/mfa` | Public + CSRF | Verify 6-digit TOTP or single-use recovery code to issue session cookie |
| `GET` / `POST` | `/api/v1/auth/mfa/{status,setup,enable,disable}` | Cookie + CSRF | Inspect MFA status, enroll TOTP key, confirm 6-digit setup, or turn off MFA |
| `POST` | `/api/v1/auth/logout` | Cookie + CSRF | Revoke session & clear cookies |
| `GET` | `/api/v1/auth/me` | Cookie | Current user, roles & permissions |

### Core Games, Publisher Overview & Admin
| Method | Path | Permission | Summary |
|---|---|---|---|
| `GET` / `POST` | `/api/v1/games` | `core.games.read` / `manage` | List/register games & issue one-time SDK key |
| `GET` / `PATCH` | `/api/v1/games/:gameId` | `core.games.read` / `manage` | Read/update game metadata & status |
| `GET` | `/api/v1/publisher/overview` & `/dashboard` | `publisher.read` | Main Dashboard payload & readiness |
| `GET` | `/api/v1/publisher/health` | `publisher.read` | Postgres/Redis latencies + Google & Unity links |
| `GET` | `/api/v1/publisher/games` | `publisher.games.read` | Publisher game directory with integration flags |
| `GET` | `/api/v1/publisher/games/:gameId` | `publisher.games.read` | Game details, placements, configs & ACKs |
| `GET` | `/api/v1/publisher/games/:gameId/integrations` | `publisher.games.read` | Game AdMob, Play, GA4 & Unity Ads link state |
| `GET` | `/api/v1/publisher/games/:gameId/monetization` | `publisher.games.read` | Game policies, placements & AdMob unit links |
| `POST` | `/api/v1/publisher/games/sync-icons` | `publisher.games.manage` | Fetch & persist official Google Play Store icons onto `Game.iconUrl` |
| `GET` | `/api/v1/publisher/audit` | `publisher.audit.read` | Paginated append-only audit explorer |
| `GET` | `/api/v1/publisher/roles` | `publisher.roles.manage` | RBAC roles & permission sets |
| `GET` / `PUT` | `/api/v1/publisher/governance` | `publisher.read` / `roles.manage` | Read or update Dual-Operator approval policy & admin MFA recommendation |
| `GET` | `/api/v1/publisher/sync/history` | `publisher.read` | Unified Google & Unity sync execution log |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/publisher/alerts/{rules,evaluate,notifications}` | `publisher.alerts.read` / `manage` | Manage smart alert rules, evaluate checks, and resolve/read notifications |

### Google OAuth & AdMob Studio
| Method | Path | Permission | Summary |
|---|---|---|---|
| `POST` | `/api/v1/publisher/admob/connections/start` | `publisher.admob.connect` | Start AdMob PKCE OAuth (`READ_ONLY` / `MONETIZATION`) |
| `POST` | `/api/v1/publisher/ga4/connections/start` | `publisher.analytics.read` | Start GA4 PKCE OAuth (`analytics.readonly`) |
| `POST` | `/api/v1/publisher/play/connections/start` | `publisher.play.release.manage` | Start Play Console PKCE OAuth |
| `GET` | `/api/v1/publisher/google-auth/callback` | Browser OAuth | Exchange & encrypt tokens via AES-256-GCM |
| `POST` | `/api/v1/publisher/admob/connections/:connectionId/verify` | `publisher.admob.read` | Re-verify AdMob OAuth connection & scopes |
| `DELETE` | `/api/v1/publisher/admob/connections/:connectionId` | `publisher.admob.connect` | Disconnect AdMob connection |
| `DELETE` | `/api/v1/publisher/google-auth/connections/:connectionId` | `publisher.admob.connect` | Disconnect any Google provider cleanly |
| `GET` | `/api/v1/publisher/admob/accounts` | `publisher.admob.read` | List connected AdMob publisher accounts |
| `POST` | `/api/v1/publisher/admob/sync` | `publisher.admob.read` | Sync AdMob accounts, apps, units & mediation |
| `GET` / `POST` | `/api/v1/publisher/admob/apps` | `publisher.admob.read` / `apps.create` | List synced AdMob apps or create via Google API |
| `PATCH` | `/api/v1/publisher/admob/apps/:adMobAppId/map-game` | `publisher.games.manage` | Map/unmap AdMob app to ESS `Game` |
| `GET` / `POST` | `/api/v1/publisher/admob/ad-units` | `publisher.admob.read` / `units.create` | List units or create real unit + mapping + Config draft |
| `GET` | `/api/v1/publisher/admob/ad-units/:adUnitId` | `publisher.admob.read` | Unit details, mappings & Google API capabilities |
| `POST` | `/api/v1/publisher/admob/ad-units/:adUnitId/map-placement` | `publisher.games.manage` | Map existing AdMob unit to game placement |
| `GET` | `/api/v1/publisher/admob/mediation` | `publisher.admob.read` | List mediation groups & ad sources |
| `POST` | `/api/v1/publisher/admob/mediation-groups` | `publisher.admob.mediation.manage` | Create AdMob mediation group |
| `POST` | `/api/v1/publisher/admob/ad-unit-mappings` | `publisher.admob.mediation.manage` | Create mediation ad-unit mapping |

### Unity Ads (`Monetization v2`)
| Method | Path | Permission | Summary |
|---|---|---|---|
| `GET` | `/api/v1/publisher/unity-ads/overview` | `publisher.unity_ads.read` | Sanitized orgs (`keyIdMasked`), synced apps, placements & sync runs |
| `POST` | `/api/v1/publisher/unity-ads/connections` | `publisher.unity_ads.connect` | Live-verify & encrypt Service Account + Stats API keys, sync org |
| `POST` | `/api/v1/publisher/unity-ads/connections/:connectionId/disconnect` | `publisher.unity_ads.connect` | Wipe keys & mark `REVOKED` without losing historical records |
| `POST` | `/api/v1/publisher/unity-ads/sync` | `publisher.unity_ads.read` | Sync apps, active/archived placements, auto-map games & fetch stats |
| `POST` | `/api/v1/publisher/unity-ads/apps` | `publisher.unity_ads.manage` | Create Unity Ads app (`dryrun` supported) |
| `PATCH` | `/api/v1/publisher/unity-ads/apps/:appId/test-mode` | `publisher.unity_ads.manage` | Toggle `forceAll` / `forceOff` / `null` test mode live |
| `PATCH` | `/api/v1/publisher/unity-ads/apps/:appId/map-game` | `publisher.unity_ads.manage` | Link Unity app to ESS game & reconcile `unityAdsReady` |
| `POST` | `/api/v1/publisher/unity-ads/placements` | `publisher.unity_ads.manage` | Idempotently create Unity placement (`dryrun` supported) |
| `POST` | `/api/v1/publisher/unity-ads/placements/:placementId/archive` | `publisher.unity_ads.manage` | Soft-archive placement in Unity Cloud (`DELETE`) |
| `POST` | `/api/v1/publisher/unity-ads/placements/:placementId/restore` | `publisher.unity_ads.manage` | Restore archived placement (`PATCH .../restore`) |
| `GET` | `/api/v1/publisher/unity-ads/test-devices` | `publisher.unity_ads.read` | List registered Unity Cloud test devices |
| `GET` | `/api/v1/publisher/unity-ads/stats` | `publisher.unity_ads.read` | Aggregate synced Unity revenue, requests, starts, views & eCPM |

### Ad Controls, Remote Config & Approvals
| Method | Path | Permission | Summary |
|---|---|---|---|
| `GET` / `PUT` | `/api/v1/publisher/ad-controls` & `/global` | `publisher.ads.policy.read` / `manage` | Read/update global hard ceilings & policies |
| `GET` / `PUT` | `/api/v1/publisher/ad-controls/games/:gameId` | `publisher.ads.policy.read` / `manage` | Read/update clamped game ad policies + draft config |
| `PATCH` | `/api/v1/publisher/ad-controls/placements/:placementId` | `publisher.ads.policy.manage` | Update placement enablement, cooldown & cap |
| `POST` / `GET` | `/api/v1/publisher/ad-controls/kill-switch` & `/events` | `publisher.ads.kill_switch` / `read` | Activate/deactivate kill switch or inspect events |
| `PATCH` | `/api/v1/publisher/ad-controls/games/:gameId/live-ops` | `publisher.liveops.manage` | Save zero-upload Live-Ops settings into remote config |
| `GET` | `/api/v1/publisher/remote-config/signing-key` | `publisher.remote_config.read` | Read Ed25519 key ID & public verification key |
| `GET` | `/api/v1/publisher/remote-config/games/:gameId/versions` | `publisher.remote_config.read` | Version history & device configuration ACKs |
| `GET` | `/api/v1/publisher/remote-config/games/:gameId/publish-preview` | `publisher.remote_config.read` | Pre-publish safety check & runtime state |
| `POST` | `/api/v1/publisher/remote-config/games/:gameId/draft` | `publisher.ads.policy.manage` / `publish` | Create monotonic `DRAFT` config snapshot |
| `POST` | `/api/v1/publisher/remote-config/versions/:versionId/submit-approval` | `publisher.ads.policy.manage` / `publish` | Submit draft to Approval Queue |
| `POST` | `/api/v1/publisher/remote-config/versions/:versionId/publish` | `publisher.remote_config.publish` | Sign approved config via Ed25519 & publish live |
| `POST` | `/api/v1/publisher/remote-config/versions/:versionId/rollback` | `publisher.remote_config.publish` | Publish new monotonic version restoring historical config |
| `GET` / `POST` | `/api/v1/publisher/approvals` & `/:approvalId/review` | `publisher.approvals.manage` | Review & approve/reject pending requests |

### Analytics, Google Play, Live-Ops, Players & Safety
| Method | Path | Permission | Summary |
|---|---|---|---|
| `GET` | `/api/v1/publisher/analytics/{overview,games,breakdowns,networks,cohorts,export}` | `publisher.analytics.read` / `export` | Revenue KPIs, cross-game table, AdMob vs Unity comparison, Cohort & ARPDAU intelligence, breakdowns & CSV/JSON export |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/publisher/analytics/scheduled-reports{,/:id,/:id/run,/runs/:id/download}` | `publisher.analytics.read` / `export` | CRUD recurring report schedules, generate persistent CSV/JSON snapshots & stream downloads |
| `POST` | `/api/v1/publisher/analytics/{sync,reconcile}` | `publisher.analytics.read` | Sync AdMob, Unity Ads & GA4 reports or compute & persist `RevenueReconciliation` snapshots |
| `PUT` | `/api/v1/publisher/games/:gameId/ga4-property` | `publisher.games.manage` | Link numeric GA4 Property ID to ESS game |
| `GET` / `POST` | `/api/v1/publisher/play/{overview,portfolio/sync,apps/link,apps/:id/sync}` | `publisher.play.read` / `release.manage` | Play overview (`portfolioMatrix`), batch portfolio sync, package link & single store sync |
| `POST` | `/api/v1/publisher/play/apps/:id/releases/draft` & `/releases/:id/commit` | `publisher.play.release.manage` / `publish` | Validate draft or commit track release (production approval-gated) |
| `GET` / `POST` | `/api/v1/publisher/play/apps/:id/reviews` & `/reviews/:id/reply` | `publisher.play.read` / `review.reply` | Filter reviews & post official developer replies |
| `GET` | `/api/v1/publisher/play/apps/:playAppLinkId/vitals` | `publisher.play.read` | Query Android Vitals crash & ANR metrics |
| `GET` / `POST` | `/api/v1/publisher/play/apps/:id/monetization` & `/purchases/verify` | `publisher.play.read` | View IAP/subscriptions or verify purchase token |
| `GET` / `POST` | `/api/v1/publisher/play/aab-gates` & `/evaluate` | `publisher.releases.gates` | List/evaluate Pre-AAB store release gates |
| `GET` / `PATCH` | `/api/v1/publisher/live-ops/{overview,pods,tables,traffic,mrr}` | `publisher.liveops.read` / `manage` | Monitor/manage pods, tables, downloads & VIP MRR |
| `GET` / `POST` | `/api/v1/publisher/players{,/ledger,/:id,/:id/wallet/adjust}` | `publisher.players.read` / `wallet.adjust` | Player 360 lookup, double-entry ledger & locked balance changes |
| `GET` / `POST` | `/api/v1/publisher/safety/bans{,/:banId/revoke}` | `publisher.safety.read` / `ban` | Issue/revoke SHA-256 hashed anti-cheat bans |
| `GET` / `POST` | `/api/v1/publisher/safety/chat-reports{,/:reportId/resolve}` | `publisher.safety.read` / `moderate` | View & resolve chat moderation reports |

### Public Game Runtime SDK & SSV Callback (`/api/v1/sdk/*`)
| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/v1/sdk/games/:gameKey/config` (or `/bootstrap`) | `X-ESS-SDK-Key` | Pull published Ed25519-signed remote configuration |
| `POST` | `/api/v1/sdk/games/:gameKey/config/ack` | `X-ESS-SDK-Key` | Report `APPLIED` / `REJECTED_*` / `OFFLINE_CACHE` ACK |
| `POST` | `/api/v1/sdk/games/:gameKey/heartbeat` | `X-ESS-SDK-Key` | Report client runtime & Unity engine heartbeat |
| `POST` | `/api/v1/sdk/games/:gameKey/rewards/verify` | `X-ESS-SDK-Key` | Poll SSV verification status for reward transaction |
| `GET` | `/api/v1/sdk/ssv/admob` | Google ECDSA SSV | Verify AdMob callback & credit idempotent reward |
| `POST` | `/api/v1/sdk/games/:gameKey/pods/heartbeat` & `/tables/sync` | `X-ESS-SDK-Key` | Report multiplayer pod metrics & active room tables |
| `POST` | `/api/v1/sdk/games/:gameKey/telemetry/events` | `X-ESS-SDK-Key` | Ingest daily downloads, matches, ad views, logins & MRR |
| `POST` | `/api/v1/sdk/games/:gameKey/players/sync` | `X-ESS-SDK-Key` | Upsert Player 360 profile & initialize wallets |
| `POST` | `/api/v1/sdk/games/:gameKey/bans/check` & `/moderation/report` | `X-ESS-SDK-Key` | Check player/device/IP bans or file chat abuse reports |

---

## 10. Unity 6 Shared SDK (`packages/ESS.PublisherSDK`) Integration Guide

UPM package `com.ess.publisher-sdk` targets **Unity 6 (`6000.3`)**:

```text
packages/ESS.PublisherSDK/
├── package.json
├── Editor/   (EssPublisherSdkSettingsAsset, EssPublisherSetupValidator)
├── Runtime/
│   ├── Core/           (EssPublisherSdk, EssSdkOptions, IEssHttpTransport, UnityWebRequestTransport)
│   ├── Configuration/  (RemoteConfigManager, RemoteConfigModels, MiniJson)
│   ├── Security/       (Ed25519Verifier, ConfigIntegrityVerifier)
│   ├── Advertising/    (AdLifecycleController, IAdMobAdapter, GoogleMobileAdsAdapter, UnityAdsLifecycleController, IUnityAdsAdapter, UnityAdsMonetizationAdapter, AdPolicyEvaluationHelper, RewardVerifierClient)
│   ├── Privacy/        (ConsentAndPrivacyController)
│   └── Diagnostics/    (DiagnosticsClient — ConfigACK, Heartbeat, SyncPlayerProfileAsync, SyncLiveTablesAsync)
└── Tests/              (EssSdkCoreTests.cs + DotNetHarness .NET 10 NUnit suite)
```

### Runtime Lifecycle (`EssPublisherSdk.InitializeAsync`)
1. `EssSdkOptions.Validate()` ensures `BaseApiUrl`, `GameKey`, `SdkClientKey`, and exact 32-byte raw Base64 `EmbeddedPublicKeyRawBase64`.
2. Loads last-known-good cached config (`IConfigCacheStore`) for instant offline startup.
3. Fetches `GET /api/v1/sdk/games/{gameKey}/config` using `X-ESS-SDK-Key`.
4. `ConfigIntegrityVerifier` & `Ed25519Verifier` validate cryptographic signature, matching `gameKey`, monotonic version (`versionNumber >= cachedVersion`), and `expiresAtUtc`.
5. `ConsentAndPrivacyController` enforces UMP consent, COPPA/age gates, and premium ad exclusions before initialization.
6. `AdLifecycleController` configures Android/iOS placement unit IDs, enforces cooldown/session caps, and hard-locks gameplay banner placements OFF.
7. `DiagnosticsClient` sends `/config/ack` and runtime `/heartbeat`.

Install in Unity 6 via *Window -> Package Manager -> Add package from disk* -> select `packages/ESS.PublisherSDK/package.json`. Run `EssPublisherSetupValidator` pre-build to catch placeholder keys or missing public keys.

---

## 11. Environment Variables & Key Generation

See `.env.example` for every key name (never commit `.env` or print credentials):
- **Server & URLs:** `NODE_ENV`, `LOG_LEVEL`, `API_HOST`, `API_PORT` (`4100`), `WEB_ORIGIN` (`http://127.0.0.1:3100`), `NEXT_PUBLIC_API_URL`, `TRUST_PROXY_HOPS`
- **Data Stores:** `DATABASE_URL` (`:5440`), `REDIS_URL` (`:6380`)
- **Security Keys:** `SESSION_COOKIE_NAME`, `SESSION_TTL_HOURS`, `SESSION_SECRET` (64 hex), `CSRF_SECRET` (64 hex), `ENCRYPTION_MASTER_KEY` (64 hex / 32 bytes AES-256), `ENCRYPTION_KEY_VERSION`
- **Remote Config Signing:** `REMOTE_CONFIG_KEY_ID`, `REMOTE_CONFIG_PRIVATE_KEY_PEM`, `REMOTE_CONFIG_PUBLIC_KEY_PEM` (generate cleanly via `node scripts/generate-remote-config-keys.mjs --write-env`)
- **Initial Seed Admin (used only when zero `SUPER_ADMIN` users exist):** `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_PASSWORD`
- **Google OAuth (server-side):** `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, plus optional isolated per-provider clients `PLAY_OAUTH_CLIENT_ID`, `PLAY_OAUTH_CLIENT_SECRET`, `GA4_OAUTH_CLIENT_ID`, `GA4_OAUTH_CLIENT_SECRET`

---

## 12. Local Setup, Automated Test Verification & Production Runbook

### Local Bootstrap
```powershell
docker compose up -d --wait
Copy-Item .env.example .env
node scripts/generate-remote-config-keys.mjs --write-env
pnpm install
pnpm db:generate
pnpm --filter @ess/api exec prisma migrate deploy
pnpm db:seed
pnpm dev:api
pnpm dev:web
```

### Automated Verification Commands & Verified Coverage
```powershell
pnpm typecheck
pnpm build
pnpm test
dotnet test "packages\ESS.PublisherSDK\Tests\DotNetHarness\ESS.PublisherSDK.DotNetHarness.csproj"
```
- **Vitest (`apps/api/src/__tests__`, `19` test files / `30` test cases):** Covers auth/RBAC/game auto-discovery (`api.integration.test.ts` — 3 tests), security hardening (`security-hardening.integration.test.ts` — 3 tests: SDK anti-enumeration/rate-limits/HTTPS/inactive lock, single-use MFA `jti`/throttling/session cap, dual-key AES fallback/OAuth session binding/governance MFA gate), background scheduler & signed Unity Ads config (`background-scheduler-and-unity-config.integration.test.ts` — 1 test), AdMob OAuth & 403 handling (`admob.integration.test.ts` — 1 test), Unity Ads v2 org/sync/stats/dryrun/idempotency (`unity-ads.integration.test.ts` — 1 test), Phase 1 consolidation/dedup/readiness (`phase1-consolidation.integration.test.ts` — 1 test), Phase 2 unit filters/Unity assessment/sync reliability/config rollout adoption (`phase2-rollout.integration.test.ts` — 1 test), Phase 3 Play track portfolio/Smart Alerts RBAC+dedup/network reconciliation (`phase3-portfolio-alerts-reconciliation.integration.test.ts` — 1 test), Phase 4 Cohort/ARPDAU intelligence, Scheduled Reports snapshots/CSV safety, Opt-In TOTP MFA enrollment/2-step challenge/single-use recovery codes, Dual-Operator self-approval blocking, and HTTPS game icon validation (`phase4-cohorts-reports-mfa.integration.test.ts` — 5 tests), global/game policy clamping & kill switches (`ad-controls.integration.test.ts` — 1 test), Ed25519 config publish/rollback/ACK/SSV (`remote-config-sdk.integration.test.ts` — 1 test), analytics filtering & CSV neutralization (`analytics.integration.test.ts` — 1 test), Play Console edits/approvals/reviews/IAP (`play.integration.test.ts` — 1 test), Pre-AAB release gates (`pre-aab-gates.integration.test.ts` — 1 test), live-ops pods/tables/MRR (`liveops.integration.test.ts` — 1 test), locked wallet ledger (`players-ledger.integration.test.ts` — 1 test), hashed bans & chat moderation (`safety-moderation.integration.test.ts` — 1 test), AES-256-GCM/Ed25519 helpers (`crypto.service.test.ts` — 3 tests), and policy resolution (`policy.unit.test.ts` — 2 tests).
- **`.NET 10` NUnit Unity SDK Harness (`ESS.PublisherSDK.DotNetHarness`, `8` tests):** Verifies Ed25519 signatures, payload tamper rejection, anti-downgrade monotonicity, LKG offline recovery, gameplay banner locking, Unity Ads lifecycle, non-loopback HTTP rejection, and player/live-table sync diagnostics (`8/8` tests; total `38` verified checks across Node + .NET).

### Backup, Safe Rollback & Production Hardening Templates
- **Encrypted Backup & Verification:** `node scripts/backup-encrypted.mjs` (and `--verify-file <path>.sql.enc`) creates AES-256-GCM encrypted gzipped Postgres dumps; `node scripts/rotate-encryption-key.mjs --apply` atomically rotates `ENCRYPTION_MASTER_KEY` while preserving existing connections.
- **Production Deployment Templates:** Hardened non-root containers (`docker/Dockerfile.api`, `docker/Dockerfile.web`), read-only/cap-dropped production Compose (`docker-compose.prod.yml`), edge rate-limited Nginx (`deploy/nginx/ess-publisher.conf`), and Caddy auto-TLS (`deploy/Caddyfile`).
- **Pre-Migration Backup:** `docker exec ess-autopilot-postgres pg_dump -U ess_pub -d ess_publisher -F p > backup.sql` (or encrypted via `backup-encrypted.mjs`).
- **No Destructive Schema Changes:** Migrations strictly add types, nullable/defaulted columns, and new tables (`NO DROP`, `NO TRUNCATE`). Archive games (`status = ARCHIVED`/`DISABLED`) instead of deleting rows.
- **Known Operational Prerequisites & Boundaries:**
  1. **AdMob Live Unit Creation (`pub-9661048212416719`):** `admob.monetization` OAuth scope is saved on the connection, while Google currently enforces `LIMITED_403` until Google grants write allowlisting (`accounts.adUnits.create`) on `pub-9661048212416719`. Read/Report sync works fully.
  2. **GA4 & Unity Stats Coverage:** GA4 Property `569932214` (`1/11` games: Flipora, `3` audience rows) and Unity Ads Org `13470006790802` (`5/11` games, `18` `ACTIVE` placements) sync cleanly (`HTTP 200`); `0` non-zero Unity impressions/revenue remain until builds serve live Unity Ads. Remaining `6/11` games need Unity Ads linking and `10/11` games need GA4 Property IDs mapped.
  3. **Remote Config Publication (`0/11`) & SDK Telemetry:** All `11` games currently have initial `DRAFT` v1 configs and await administrator approval/publication plus runtime Unity 6 SDK builds emitting `/heartbeat` and `/config/ack`.
  4. **Production Deployment:** Replace development secrets, set `TRUST_PROXY_HOPS`, rotate Ed25519 keys cleanly by `REMOTE_CONFIG_KEY_ID`, and deploy behind HTTPS reverse proxy with private Postgres & Redis.
