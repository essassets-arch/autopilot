# ESS Publisher Control Center (`D:\autopilot`) — Phase 1 Setup & Runbook

## 1. Architecture Summary (Phase 1 Foundation)
- **Standalone Monorepo:** `pnpm` workspace containing:
  - `packages/shared` (`@ess/shared`): RBAC permission constants, system role definitions, Zod validation schemas, and shared enums.
  - `apps/api` (`@ess/api`): Fastify 5 TypeScript backend (`:4100`), Prisma 7 + `@prisma/adapter-pg` + PostgreSQL 16, Redis 7 (`ioredis` + `rate-limiter-flexible`), Argon2id password hashing, HttpOnly cookie sessions + signed CSRF protection, AES-256-GCM envelope encryption helpers, Ed25519 config signing helpers, Core authoritative `Game` registry with transactional auto-discovery into `PublisherGameProfile`, `GameAdPolicy`, and initial `DRAFT` `RemoteConfigVersion`.
  - `apps/web` (`@ess/web`): Next.js 16 App Router UI (`:3100`) with unified `/super-admin/publisher` navigation (Sections A–I), `/login` with password visibility toggle, live Publisher Dashboard, Portfolio Overview, All Games + Register ESS Game drawer + one-time SDK client key modal, 10-tab Game Details page, Roles & Permissions viewer, Audit Logs explorer, and Integration Health & Sync History.

## 2. Local Development Commands
```powershell
# 1. Start isolated Postgres 16 (port 5440) and Redis 7 (port 6380)
docker compose up -d

# 2. Generate Prisma Client, apply migrations, and seed RBAC + bootstrap Super Admin
pnpm db:generate
pnpm --filter @ess/api exec prisma migrate deploy
pnpm db:seed

# 3. Build shared types, typecheck, and run tests
pnpm typecheck
pnpm test

# 4. Run API (:4100) and Web (:3100)
pnpm dev:api
pnpm dev:web
```

## 3. Rollback Strategy
- Migrations are forward-only (`prisma migrate deploy`) with zero destructive `DROP` or `TRUNCATE` statements.
- Capture a pre-migration snapshot (`docker exec ess-autopilot-postgres pg_dump -U ess_pub ess_publisher > backup.sql`) before applying future schema updates.
- Game archival (`status = ARCHIVED` / `DISABLED`) preserves historical analytics and audit trail rows.
