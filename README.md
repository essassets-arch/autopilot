# ESS Publisher Control Center (`D:\autopilot`)

Centralized Publisher Control Center integrated into **ESS Super Admin** + **ESS Platform Core**, with a shared **Unity 6 (`6000.3.29f1`) Publisher SDK**.

## Workspace Layout

- `packages/shared` (`@ess/shared`): Unified RBAC permission constants (`ALL_PERMISSIONS`, `SYSTEM_ROLES`), domain enums, and Zod validation schemas.
- `apps/api` (`@ess/api`): Fastify 5 TypeScript backend (`127.0.0.1:4100`), Prisma 7 (`@prisma/adapter-pg`) + PostgreSQL 16 (`127.0.0.1:5440`), Redis 7 (`127.0.0.1:6380`, `ioredis` + `rate-limiter-flexible`), Argon2id auth, HttpOnly/SameSite session cookies, CSRF double-submit protection, AES-256-GCM envelope encryption for OAuth tokens, Ed25519 remote config signing, Google AdMob / GA4 / Google Play API clients, and idempotent AdMob SSV verification.
- `apps/web` (`@ess/web`): Next.js 16 App Router console (`127.0.0.1:3100`) styled around the 6-page light+dark Publisher Hub architecture:
  1. `01 · Dashboard` (`/super-admin/publisher`)
  2. `02 · Games` (`/super-admin/publisher/games` & `/super-admin/publisher/games/[gameId]` with Overview, Ad Units & Placements, Analytics, Remote Config, Health & ACKs)
  3. `03 · AdMob Studio` (`/super-admin/publisher/admob` — OAuth connect, AdMob Apps, Ad Unit Studio, Inventory & Placement Mappings, Mediation Studio, Sync History)
  4. `04 · Ad Controls` (`/super-admin/publisher/ad-controls` — Global ceilings, Per-Game intensity/frequency/country rules, Placements, Audited Multi-Scope Kill Switch)
  5. `05 · Analytics` (`/super-admin/publisher/analytics` — Main Overview, All Games Revenue, Revenue Breakdowns, GA4 Audience & Honest Reach, Server-Side Filters, CSV/JSON Export)
  6. `06 · Google Play` (`/super-admin/publisher/google-play` — Applications, Release Drafts + Approval Gate + Commit, Reviews & Replies, Purchases & Subscriptions, Android Vitals)
  - `Settings` (`/super-admin/settings` — Approval Queue for Remote Config & Production Play Releases, Roles & Permissions, Audit Logs, Sync & Dependency Health)
- `packages/ESS.PublisherSDK` (`ESS.PublisherSDK` Unity UPM package + `.NET 10` NUnit test harness `Tests/DotNetHarness`): Ed25519 signature verification, version-monotonic offline LKG cache, UMP/consent gate hooks, ad lifecycle, SSV callback helper, heartbeat, and configuration acknowledgement.

## Quick Start

```powershell
# 1. Start isolated PostgreSQL 16 (:5440) and Redis 7 (:6380)
docker compose up -d --wait

# 2. Generate Prisma Client, apply migrations, and seed RBAC + bootstrap Super Admin
pnpm db:generate
pnpm --filter @ess/api exec prisma migrate deploy
pnpm db:seed

# 3. Typecheck, build all workspaces, and run API + Unity SDK tests
pnpm typecheck
pnpm build
pnpm test
dotnet test "packages\ESS.PublisherSDK\Tests\DotNetHarness\ESS.PublisherSDK.DotNetHarness.csproj"

# 4. Run development servers (API :4100, Web :3100)
pnpm dev:api
pnpm dev:web
```

## Production & Rollback Notes

- Configure non-default `SESSION_SECRET`, `CSRF_SECRET`, `ENCRYPTION_MASTER_KEY`, `REMOTE_CONFIG_PRIVATE_KEY_PEM`, `REMOTE_CONFIG_PUBLIC_KEY_PEM`, and server-side `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` before enabling live Google OAuth or production traffic.
- All Prisma migrations are forward-only (`prisma migrate deploy`) without destructive `DROP` or `TRUNCATE` statements. Take a Postgres dump (`docker exec ess-autopilot-postgres pg_dump -U ess_pub ess_publisher > backup.sql`) prior to any schema upgrade.
- See [`docs/ARCHITECTURE_AND_RUNBOOK.md`](docs/ARCHITECTURE_AND_RUNBOOK.md) for the complete architecture, API surface, security guarantees, and test verification details.
