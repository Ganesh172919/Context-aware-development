# ContextOS Cloud (Paid) — Local Dev + Production Scaffold

This folder adds the **ContextOS Cloud** surface (auth, bundle sync, metrics dashboard, API keys, billing) on top of the OSS `cad` CLI/SDK.

## What's here

- `cloud/apps/web/` — Next.js app (marketing + dashboard + REST API routes under `/api/v1`)
- `cloud/supabase/` — Supabase schema + migrations (tables + RLS + storage buckets)
- `cloud/openapi/` — OpenAPI spec for the public Cloud API

## Local quickstart (recommended)

Prereqs:

- Node.js >= 20
- Docker Desktop (for local Supabase)
- Supabase CLI (`supabase`)

Steps:

1. Start Supabase (from `cloud/supabase/`):

```powershell
cd cloud/supabase
supabase start
supabase db reset
```

2. Create env file for the web app (from `cloud/apps/web/`):

```powershell
cd cloud/apps/web
Copy-Item .env.example .env.local
```

Fill values from `supabase status` output:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

Optional (recommended for local testing): enable dev-mode auth shortcut:

```text
CONTEXTOS_DEV_MODE=1
```

3. Run the web app:

```powershell
cd cloud/apps/web
npm install
npm run dev
```

4. Use with the CLI (local dev auth):

```powershell
cad cloud login --url http://localhost:3000 --api-key dev
cad cloud project create --name "my-repo" --link
cad cloud push
cad cloud pull
cad cloud metrics push
```

## Production (Vercel + Supabase)

1. Supabase

- Create a Supabase project.
- Apply SQL migrations in `cloud/supabase/migrations/`.
- Storage buckets `bundles` and `support-bundles` are created by the migration.

2. Vercel

- Deploy `cloud/apps/web` as a Next.js project.
- Set env vars (see `cloud/apps/web/.env.example`) and ensure:
  - `CONTEXTOS_DEV_MODE=0`
  - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY` (server-side only)

3. Stripe (optional for MVP)

- Create a recurring price and set `STRIPE_PRICE_PRO_MONTHLY`.
- Set `STRIPE_SECRET_KEY`.
- Configure a webhook endpoint at `/api/stripe/webhook` and set `STRIPE_WEBHOOK_SECRET`.
