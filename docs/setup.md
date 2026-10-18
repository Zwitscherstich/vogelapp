# Setup

How the Vogeltagebuch is put together and how to get it running somewhere new.

## What runs where

| Part | Where | Notes |
|---|---|---|
| App (Next.js 16, React 19) | Vercel | Pure client app, no API routes. Installable PWA with offline mode. |
| Database + photo storage | Supabase (managed today; moving to the YunoHost VPS, see [`deploy/vps/README.md`](../deploy/vps/README.md)) | The browser talks to it directly via `@supabase/supabase-js`. |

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
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co   # or https://db.<your-domain> after the move
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
```

There's no separate dev database. Local dev runs against the same database as
production, so be careful with deletes. To get an isolated copy, run the
Docker stack from `deploy/vps/` on another subdomain and import a dump into it.

Other scripts:

- `npm run build` builds for production, the same build Vercel runs.
- `npm run test:chips` runs the unit tests for the quick-add suggestion ranking (`node:assert`, no framework).
- `node scripts/check-snapshot-queries.mjs` checks the quick-add queries against the real database using `.env.local`.

## Database schema

- `supabase-setup.sql` is the original schema: `vogelarten`, `beobachtungen`, `beobachtung_vogelarten`, `fotos`, plus RLS policies and the species list.
- `migration-*.sql` holds changes made later by hand in the Supabase SQL editor.

These files are **not complete**. Columns such as `beobachtungen.land`, and
the update and delete policies, were added directly in the database. The live
database is the source of truth. After the move to the VPS, export the real
schema into the repo:

```sh
docker compose exec -T db pg_dump -U postgres -n public --schema-only --no-owner > schema.sql
```

Rules the code relies on (details in `docs/superpowers/plans/`):

- PostgREST returns at most 1000 rows per query and silently cuts the rest. Always page through results with `ladeAlleZeilen()` from `src/lib/supabase.ts`.
- Never delete-and-reinsert rows in `beobachtung_vogelarten`. Doing so once caused data loss.

## Offline mode

- `public/sw.js` caches the main pages so the app opens without a network.
- `src/lib/offlineDb.ts` (IndexedDB) queues observations made offline, and `src/lib/sync.ts` sends them to the database once the device is back online.

## Deploying

- **App:** push to GitHub, and Vercel builds it. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel's project settings. They are built into the app, so redeploy after changing them.
- **Database server:** see [`deploy/vps/README.md`](../deploy/vps/README.md). It covers setup on YunoHost, moving the data, and backups.
