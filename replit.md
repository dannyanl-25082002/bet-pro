# BetPro — Plataforma de Apuestas Deportivas

Plataforma profesional de apuestas deportivas para Cuba con soporte para pagos cubanos (Transfermóvil, EnZona, Saldo Móvil), panel de administración completo, y sistema de billetera integrado.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/scripts run seed` — seed the database with sports, leagues, teams, events, markets, and demo users
- Required env: `DATABASE_URL` — Postgres connection string, `SESSION_SECRET` — JWT signing secret

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5 (built with esbuild to `dist/index.mjs`, restarts rebuild automatically)
- DB: PostgreSQL + Drizzle ORM
- Frontend: React 19 + Vite + TailwindCSS + shadcn/ui
- State: TanStack Query v5
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec → `lib/api-client-react`)
- Build: esbuild (ESM bundle)

## Where things live

- `lib/db/src/schema.ts` — source of truth for all DB tables
- `lib/api-spec/openapi.yaml` — OpenAPI contract (source of truth for API shape)
- `lib/api-client-react/src/generated/` — generated React Query hooks and Zod schemas (do not edit)
- `artifacts/api-server/src/routes/` — Express route handlers (one file per resource)
- `artifacts/betpro/src/pages/` — all user-facing React pages
- `artifacts/betpro/src/pages/admin/` — all admin panel pages
- `scripts/src/seed.ts` — seed script with 8 sports, 8 leagues, 14 teams, 5 events

## Architecture decisions

- **Contract-first API**: OpenAPI spec → Orval codegen → typed hooks. Never write fetch calls manually.
- **JWT in localStorage**: token key is `betpro_token`; `setAuthTokenGetter` wired in `lib/auth.tsx` on app load.
- **Decimal fields as text**: all monetary amounts stored as `decimal()` in Drizzle (maps to text in Postgres) — always parse with `parseFloat()` on the frontend.
- **API rebuild on dev**: the API dev script runs `build && start` on every restart. Changes to routes require restarting the `artifacts/api-server: API Server` workflow.
- **TanStack Query v5**: `UseQueryOptions` requires `queryKey` — use `{ queryKey: [...], enabled: ... } as any` for inline options passed to hooks that accept optional query params.

## Product

- User registration/login, forgot password flow
- Browse sports, leagues, events with real-time odds
- Live betting with score tracking
- Bet slip with multi-bet support, place bets in one click
- Wallet with balance, deposit (Transfermóvil/EnZona/Saldo Móvil), withdrawal
- Bet history with status tracking
- Admin panel: user management, event/sport management, deposit/withdrawal review, financial reports, audit log, payment method settings

## Demo Accounts

- Se crean con `pnpm --filter @workspace/scripts run seed` (solo desarrollo; bloqueado en producción).
- **Admin**: `admin@betpro.cu`; la contraseña es `SEED_ADMIN_PASSWORD` o una generada que el seed muestra una vez.
- **User** (solo desarrollo): `juan@betpro.cu` / `Test123!`
- En producción, crea el admin con `ADMIN_EMAIL=... ADMIN_PASSWORD=... pnpm --filter @workspace/scripts run create-admin`.

## Gotchas

- After editing any file in `artifacts/api-server/src/`, restart the `artifacts/api-server: API Server` workflow to trigger a rebuild and pick up changes.
- Import from `@workspace/api-client-react` directly (not from `src/` subpaths). It exports everything from `generated/api`, `generated/api.schemas`, and `custom-fetch`.
- `DepositReview` uses `action` + `adminNotes` fields (not `status`/`adminNote`). `WithdrawalReview` uses `action: "completed" | "rejected"`.
- `BalanceAdjustInput` requires `{ amount, type: "add"|"subtract", reason }`.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
