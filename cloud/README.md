# ContextOS Cloud

ContextOS Cloud is the optional control plane that extends the local-first CLI/SDK product with hosted project coordination, runners, artifacts, usage tracking, and billing.

The core product still works locally with `cad`. Cloud exists to coordinate teams, remote execution, and account-backed workflows without moving the source of truth for core logic out of the CLI.

## Surfaces

- `cloud/apps/web/`: Next.js dashboard plus REST APIs
- `cloud/apps/worker/`: background scheduler and worker process
- `cloud/openapi/`: versioned API contracts
- `cloud/supabase/`: schema, migrations, and local development state

## API Versioning

- `v3` is the active contract for new feature work.
- Older versions remain compatibility-only and should receive fixes or deprecation handling, not new product design.

## Local Development

Prerequisites:

- Node.js 20+
- Docker Desktop
- Supabase CLI

Start local Supabase:

```powershell
cd cloud/supabase
supabase start
supabase db reset
```

Start the web app:

```powershell
cd cloud/apps/web
Copy-Item .env.example .env.local
npm install
npm run dev
```

Start the worker:

```powershell
cd cloud/apps/worker
npm install
$env:CONTEXTOS_WEB_URL="http://localhost:3000"
$env:CONTEXTOS_INTERNAL_API_TOKEN="0123456789abcdef"
npm run dev
```

Recommended validation:

```powershell
npm run cloud:web:typecheck
npm run cloud:web:test
npm run cloud:worker:typecheck
npm run cloud:worker:test
```

## Using Cloud From The CLI

```powershell
cad cloud login --url http://localhost:3000 --api-key dev
cad cloud project create --name "my-repo" --link
cad cloud push
cad cloud pull
cad cloud project sync
```

## Production Notes

- Deploy `cloud/apps/web` as the user-facing control plane.
- Run `cloud/apps/worker` as the background scheduler/runner process.
- Keep health probes enabled for both containers.
- Treat Cloud deployment health as additive to, not a substitute for, CLI release health.
