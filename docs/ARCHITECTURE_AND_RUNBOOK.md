# ESS Publisher Control Center — Architecture & Operations Runbook

## 1. Completed Architecture (All 6 Publisher Pages + Settings + Unity 6 SDK)

### Navigation & Frontend Modules (`@ess/web`)
- **6-Page Floating Shell (`/super-admin/publisher/*` + `/super-admin/settings`):**
  - `01 · Dashboard` (`/super-admin/publisher`) — Portfolio KPIs, auto-discovered games, Integration Readiness ring, Recent Activity timeline, live today estimated AdMob revenue summary.
  - `02 · Games` (`/super-admin/publisher/games`, `/super-admin/publisher/games/[gameId]`) — Authoritative Platform Core game registry, `+ Register ESS game` drawer + one-time SDK client key modal, per-game Overview, Ad Units & Placements, Game Analytics tab, Ed25519 Remote Configuration & Rollback, Device ACKs & Heartbeats.
  - `03 · AdMob Studio` (`/super-admin/publisher/admob`) — PKCE OAuth connection (`admob.readonly` / `admob.monetization`), AdMob Account Overview, App creation & mapping, Idempotent Ad Unit Studio (handles Google `403` limited write access cleanly without creating fake IDs), Inventory & Placement Mapping, Mediation Studio, Sync History.
  - `04 · Ad Controls` (`/super-admin/publisher/ad-controls`) — Global policy ceilings (`resolveEffectiveAdPolicy`), Per-Game intensity presets (`LOW`, `MEDIUM`, `HIGH`, `CUSTOM`), frequency/cooldown/session cap, country eligibility, placement overrides, and audited multi-scope `KillSwitchEvent` ledger.
  - `05 · Analytics` (`/super-admin/publisher/analytics`) — Overview KPIs (today/yesterday/7d/30d/month), All Games Revenue sortable table, Country/Format/Ad Unit/Ad Source breakdowns, GA4 Active & New Users (`PUT /games/:gameId/ga4-property`), explicit `uniqueAdReach = null` (`"Not available from connected data sources"`), per-currency totals, formula-injection-neutralized CSV & JSON exports.
  - `06 · Google Play` (`/super-admin/publisher/google-play`) — Play OAuth connection (`androidpublisher`, `playdeveloperreporting`), package linking, Release Draft & Validate (`POST /play/apps/:id/releases/draft`), Approval-gated `production` commit (`409 APPROVAL_REQUIRED` until approved in `Settings -> Approvals`), Reviews filtering & developer replies, Android Vitals Crash & ANR rates, In-App Products/Subscriptions/Voided Purchases & token verification.
  - `Settings` (`/super-admin/settings`) — Unified Approval Queue (`REMOTE_CONFIG_PUBLISH` & `PLAY_RELEASE_EDIT`), Roles & Permissions matrix, Audit Log explorer, System Health & Sync Run viewer.

### API & Security Highlights (`@ess/api`)
- Strict single-source Platform Core `Game` table (`@ess/shared` + Prisma) with auto-created `PublisherGameProfile`, `GameAdPolicy`, and initial `DRAFT` `RemoteConfigVersion`.
- Encrypted OAuth refresh/access tokens at rest (`AES-256-GCM` with `ENCRYPTION_MASTER_KEY` + version tag; never serialized in responses or audit logs).
- Asymmetric Ed25519 signatures over canonicalized remote configurations so the Unity 6 SDK verifies payloads offline using only the embedded public key while rejecting tampered payloads and version downgrades.
- Google AdMob Rewarded SSV callback verification using fetched Google ECDSA public keys (`verifiers.json`) + `RewardTransaction` idempotency keys.
- All Play production release commits and Remote Config publishes (unless emergency kill-switch bypass by authorized admin) require explicit entries in `ApprovalRequest`.

### Unity 6 SDK (`packages/ESS.PublisherSDK`)
- Runtime modules: `Core` (`EssPublisherClient`, `EssConfigModels`, `EssSecurity`), `Configuration`, `Advertising`, `Privacy`, `Diagnostics` + `Editor` (`EssPublisherSettings`) + `Tests/DotNetHarness` NUnit verification under `.NET 10`.
- Compatible with Unity `6000.3.29f1` (`package.json`, `.asmdef` assemblies).

## 2. Environment Variables (`.env`)
See `.env.example` for every key. Never commit `.env` or print secrets in logs:
- Core: `NODE_ENV`, `API_HOST`, `API_PORT`, `WEB_ORIGIN`, `NEXT_PUBLIC_API_URL`, `DATABASE_URL`, `REDIS_URL`
- Auth & Crypto: `SESSION_COOKIE_NAME`, `SESSION_TTL_HOURS`, `SESSION_SECRET`, `CSRF_SECRET`, `ENCRYPTION_MASTER_KEY`, `ENCRYPTION_KEY_VERSION`, `TRUST_PROXY_HOPS`
- Remote Config: `REMOTE_CONFIG_KEY_ID`, `REMOTE_CONFIG_PRIVATE_KEY_PEM`, `REMOTE_CONFIG_PUBLIC_KEY_PEM`
- Bootstrap Admin: `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_PASSWORD`
- Google OAuth 2.0 (server-side only): `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`

## 3. Verification Commands
```powershell
pnpm typecheck
pnpm build
pnpm test
dotnet test "packages\ESS.PublisherSDK\Tests\DotNetHarness\ESS.PublisherSDK.DotNetHarness.csproj"
```

## 4. Known External Prerequisites (Not Fabricated Locally)
- Real Google OAuth consent, live AdMob Reporting / `admob.monetization` write permissions, live GA4 Property queries, and live Google Play Developer API / Reporting API calls require operator-provisioned Google Cloud OAuth credentials in `.env` and authorized Google accounts.
- Native Android/iOS Unity Editor compilation and Google Mobile Ads runtime mediation ads require opening `packages/ESS.PublisherSDK` inside Unity Editor `6000.3.29f1` with the Google Mobile Ads Unity plugin installed.
