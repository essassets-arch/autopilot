# ESS Publisher Control Center — UI Design System & 6-Page Architecture

**Target Workspace:** `D:\autopilot` (`apps/web`)  
**Design Theme:** Bright Light-First Executive Console + Toggleable Dark Mode (`Bricolage Grotesque`, `DM Sans`, `JetBrains Mono`)

---

## 1. Visual Tokens & Theming (`apps/web/src/app/globals.css`)

| Token | Light Mode (`:root`) | Dark Mode (`[data-theme="dark"]`) | Usage |
|---|---|---|---|
| `--canvas` | `#e8eefb` | `#0a0f1f` | Page backdrop |
| `--surface` | `#ffffff` | `#121a31` | Floating sidebar, topbar pill, cards, drawers, modals |
| `--soft` | `#f3f6fd` | `#18213d` | Inputs, nested rows, user card, empty state fill |
| `--line` | `#dfe6f5` | `#26325a` | Table dividers, timeline track, KPI separators |
| `--ink` | `#0e1730` | `#eaf0ff` | Primary typography |
| `--muted` | `#5d6a85` | `#9aa8cc` | Secondary labels & metadata |
| `--blue` | `#2f5bff` | `#6c8cff` | Primary CTAs, active nav pill, greeting hero, progress ring |
| `--sun` | `#ffb938` | `#ffb938` | Avatar, warnings, game tiles |
| `--mint` | `#0fa874` | `#3ddca0` | Healthy/Active badges, timeline dots |
| `--coral` | `#f0523c` | `#ff8a78` | Errors, Kill Switch, denied events |
| `--violet` | `#7a4dff` | `#7a4dff` | Game tile accent |

---

## 2. Final 6-Page Sidebar & Route Structure

1. **`01 · Dashboard`** (`/super-admin/publisher`) — Greeting hero with overlapping game tiles, 4-column KPI strip, auto-discovered games table, SVG readiness progress ring, timeline recent activity, and Kill Switch alert banner.
2. **`02 · Games`** (`/super-admin/publisher/games` & `/games/[gameId]`) — Pill search/filter toolbar, `+ Register ESS game` slide-over drawer, one-time SDK Key modal, and **5-tab Game Details** (`Overview`, `Monetization`, `Analytics`, `Configuration`, `Activity & Health`).
3. **`03 · AdMob Studio`** (`/super-admin/publisher/admob`) — Single page with tabs: `Account`, `Applications`, `Create Ad Unit`, `Ad Unit Inventory`, `Mediation`, `Synchronization`.
4. **`04 · Ad Controls`** (`/super-admin/publisher/ad-controls`) — Single page with tabs: `Global Controls`, `Game Controls`, `Ad Intensity`, `Kill Switch`.
5. **`05 · Analytics`** (`/super-admin/publisher/analytics`) — Single page with shared server-side filters (`Date range`, `Game`, `Format`) and tabs: `Overview`, `All Games`, `Revenue`, `Audience & Reach`.
6. **`06 · Google Play`** (`/super-admin/publisher/google-play`) — Single page with 5 tabs: `Applications`, `Releases`, `Reviews`, `Purchases & Subscriptions`, `Android Vitals`.
7. **`Settings`** (`/super-admin/settings`) — Unified ESS Super Admin administration (`Roles & Permissions`, `Audit Logs`, `System Health`), separated from the 6 Publisher Hub pages.

*Retired Phase 1 routes (`/portfolio`, `/integrations/sync`, `/admin/roles`, `/admin/audit`) redirect cleanly to their consolidated destinations.*
