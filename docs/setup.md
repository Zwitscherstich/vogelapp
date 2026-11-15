# Setup

How the Vogeltagebuch is put together and how to get it running somewhere new.

## What runs where

| Part | Where | Notes |
|---|---|---|
| App (Next.js 16, React 19) | Vercel: https://vogelapp.vercel.app (team `zwitscherstichs-projects`, project `vogelapp`) | Pure client app, no API routes. Installable PWA with offline mode. |
| Database + photo storage | Self-hosted on the YunoHost VPS, at https://elters-reisen.de/vogelapp-db (Docker in `/home/admin/vogelapp`, see [`deploy/vps/README.md`](../deploy/vps/README.md)) | The browser talks to it directly via `@supabase/supabase-js`. |

Until 15 Nov 2026 the database ran on managed Supabase. That project is kept untouched for a while as a
fallback; switching back means pointing the two Vercel variables at it again
and redeploying.

The app uses only two Supabase features: the **database through the REST API**
(`supabase.from(...)`) and **storage** for photos (bucket `fotos`, public).
It doesn't use login, realtime, RPCs or edge functions. Access is the public
anon key plus Row Level Security policies that allow everything. Anyone with
the URL and key can read and write.

## Local development

Requirements: Node 24 (the test scripts run TypeScript directly) and npm.

```sh
npm install
cp .env.local.example .env.local   # then fill in, see below
npm run dev                        # http://localhost:3000
```

`.env.local` (not in git):

```
NEXT_PUBLIC_SUPABASE_URL=https://elters-reisen.de/vogelapp-db
NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY from /home/admin/vogelapp/.env on the VPS>
```

There's no separate dev database. Local dev runs against the same database as
production, so be careful with deletes. To get an isolated copy, run the
Docker stack from `deploy/vps/` locally or under another path and import a
backup dump into it.

Other scripts:

- `npm run build` builds for production, the same build Vercel runs.
- `npm run test:chips` runs the unit tests for the quick-add suggestion ranking (`node:assert`, no framework).
- `node scripts/check-snapshot-queries.mjs` checks the quick-add queries against the real database using `.env.local`.

## Database schema

- [`deploy/vps/schema.sql`](../deploy/vps/schema.sql) is the **source of truth**: the live schema on the VPS (tables `vogelarten`, `beobachtungen`, `beobachtung_vogelarten`, `fotos`, RLS policies for read/insert/update/delete, the public `fotos` bucket). Schema changes go into the database and into this file.
- `supabase-setup.sql` (original schema plus the species list) and `migration-*.sql` are historical and incomplete: columns like `beobachtungen.land` and the update/delete policies were added by hand back then.

To check the file against the live database, on the server:

```sh
cd ~/vogelapp && docker compose exec -T db pg_dump -U postgres -n public --schema-only --no-owner
```

Rules the code relies on (details in `docs/superpowers/plans/`):

- PostgREST returns at most 1000 rows per query and silently cuts the rest. Always page through results with `ladeAlleZeilen()` from `src/lib/supabase.ts`.
- Never delete-and-reinsert rows in `beobachtung_vogelarten`. Doing so once caused data loss.

## Offline mode

- `public/sw.js` caches the main pages so the app opens without a network.
- `src/lib/offlineDb.ts` (IndexedDB) queues observations made offline, and `src/lib/sync.ts` sends them to the database once the device is back online.

## Deploying

- **App:** push to GitHub, and Vercel builds it. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel's project settings. They are built into the app, so redeploy after changing them.
- **Database server:** see [`deploy/vps/README.md`](../deploy/vps/README.md). It covers the setup on YunoHost (Redirect app + nginx file under `elters-reisen.de/vogelapp-db`), moving the data, maintenance and backups (nightly at 3:15 via admin's crontab into `/home/admin/vogelapp/backups/`, 7 days kept, on the server only).
