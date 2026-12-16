# ESS Publisher Control Center (`D:\autopilot`)

Centralized **Publisher Control Center** integrated into ESS Super Admin and ESS Platform Core, paired with a shared **Unity 6 (`com.ess.publisher-sdk`)** package for signed remote config, Google AdMob, Unity Ads (`Monetization v2`), Google Play, GA4, Live-Ops, Wallets, and Safety.

## Complete Documentation

Everything for this project — System Architecture, UI Navigation & Design Tokens, Backend Modules, 53-Model Database Schema, Security & Cryptography, Google & Unity Cloud Integrations, Full API/SDK Reference, Unity 6 SDK Guide, and Operations Runbook — lives in one single document:

- **[Master Documentation (`docs/MASTER_DOCUMENTATION.md`)](docs/MASTER_DOCUMENTATION.md)**

## Quick Commands

```powershell
# Start isolated PostgreSQL (:5440) and Redis (:6380)
docker compose up -d --wait

# Migrate & seed RBAC
pnpm db:generate
pnpm --filter @ess/api exec prisma migrate deploy
pnpm db:seed

# Verify builds & automated test suites
pnpm typecheck
pnpm build
pnpm test
dotnet test "packages\ESS.PublisherSDK\Tests\DotNetHarness\ESS.PublisherSDK.DotNetHarness.csproj"

# Run development servers (API :4100, Web :3100)
pnpm dev:api
pnpm dev:web
```
