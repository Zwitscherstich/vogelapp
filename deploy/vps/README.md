# Database server on the YunoHost VPS

Since 15 Nov 2026 the app's database and photo storage run on the YunoHost VPS
instead of managed Supabase. The app only ever used Supabase's database
(through its REST API) and photo storage, so this folder runs just those parts
in Docker: Postgres, PostgREST and the storage API. The app code is unchanged:
it keeps using `@supabase/supabase-js`, only `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY` on Vercel point here.

```
browser ──https──▶ YunoHost nginx, elters-reisen.de (Let's Encrypt)
                     ├─ /vogelapp-db/rest/v1/    ─▶ 127.0.0.1:8431  PostgREST ─┐
                     └─ /vogelapp-db/storage/v1/ ─▶ 127.0.0.1:8432  storage  ──┴─▶ Postgres
```

- **API address:** `https://elters-reisen.de/vogelapp-db` (this is `PUBLIC_URL`
  in `.env` and `NEXT_PUBLIC_SUPABASE_URL` on Vercel).
- **Files on the server:** `/home/admin/vogelapp` (a copy of this folder plus
  `.env`, `volumes/` with database and photos, and `backups/`). The `admin`
  user is in the `docker` group, so nothing here needs sudo.
- The containers only listen on 127.0.0.1. Nothing is reachable from outside
  except through YunoHost's nginx. RAM use is roughly 300–500 MB.

## How the path is wired into YunoHost

There is no own subdomain (no access to the DNS zone), so the API lives under
a path of the existing domain. Two pieces make that work, and both are needed:

1. **YunoHost "Redirect" app** installed at `elters-reisen.de/vogelapp-db`,
   permission **Visitors**. Its only job is to make the path public: without
   it, YunoHost's SSO login catches every request and the app gets a login page
   instead of data.
2. **`nginx/vogelapp-path.conf`**, copied to
   `/etc/nginx/conf.d/elters-reisen.de.d/vogelapp-path.conf`. It does the
   actual routing. The Redirect app alone can't, because:
   - there are two services on two ports (REST 8431, storage 8432), and the
     Redirect app forwards to one target only;
   - the prefix `/vogelapp-db/rest/v1/` has to be stripped completely;
   - nginx accepts only 1 MB uploads by default, the file raises that to 50 MB
     for photos (phone photos are 3–10 MB);
   - the storage API sends no CORS headers itself (in Supabase's own stack the
     Kong gateway adds them), so the file answers the browser's preflight and
     adds `Access-Control-Allow-Origin`.

The more specific locations in our file win over the Redirect app's
`/vogelapp-db/` location, so the Redirect app's own target doesn't matter.

## Setting it up again from scratch

Run these as `admin` on the server unless marked `sudo`.

```sh
# 1. Files: copy this folder (from a checkout of the repo) to the server
#    (with LF line endings!), e.g. from your PC:
git archive --format=tar HEAD deploy/vps | ssh <vps> 'mkdir -p ~/vogelapp && tar -x -C ~/vogelapp --strip-components=2'

# 2. Secrets
cd ~/vogelapp
umask 077
grep -v -E '^(PUBLIC_URL|POSTGRES_PASSWORD|JWT_SECRET|ANON_KEY|SERVICE_ROLE_KEY)=' .env.example > .env
echo 'PUBLIC_URL=https://elters-reisen.de/vogelapp-db' >> .env
node generate-keys.mjs >> .env
chmod +x backup.sh

# 3. Containers
docker compose up -d
docker compose ps                        # db healthy, rest + storage up
curl -s http://127.0.0.1:8432/status     # 200

# 4. YunoHost: install the Redirect app at /vogelapp-db (Visitors) in the
#    admin panel, then:
sudo cp nginx/vogelapp-path.conf /etc/nginx/conf.d/elters-reisen.de.d/vogelapp-path.conf
sudo nginx -t && sudo systemctl reload nginx
curl -s -o /dev/null -w '%{http_code}\n' https://elters-reisen.de/vogelapp-db/storage/v1/status   # 200

# 5. Schema (tables, policies, public "fotos" bucket)
docker compose exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < schema.sql
```

`schema.sql` is the live schema and the source of truth for the database
structure (the older `supabase-setup.sql` / `migration-*.sql` in the repo root
are incomplete). Change it together with the database.

Then either restore a backup (see below) or copy data over (next section).
Finally set the two variables on Vercel and **redeploy** (the `NEXT_PUBLIC_*`
values are built into the app):

- `NEXT_PUBLIC_SUPABASE_URL` = `https://elters-reisen.de/vogelapp-db`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` = `ANON_KEY` from `~/vogelapp/.env`

## Copying data from a Supabase project (how the move was done)

There was no database password for the old project, so the data was copied
through the REST APIs instead of `pg_dump`. Run from a repo checkout on your
PC after `npm install`; keys only via environment variables.

```sh
# Rows of all four tables, with their original ids, in foreign-key order.
# OLD_KEY may be the anon key: all tables are publicly readable.
OLD_URL=https://<project>.supabase.co OLD_KEY=... \
NEW_URL=https://elters-reisen.de/vogelapp-db NEW_SERVICE_KEY=<SERVICE_ROLE_KEY from .env> \
node deploy/vps/copy-data.mjs

# Photo files of the "fotos" bucket (needs the old project's service_role key).
OLD_URL=https://<project>.supabase.co OLD_SERVICE_KEY=... \
NEW_URL=https://elters-reisen.de/vogelapp-db NEW_SERVICE_KEY=... \
node deploy/vps/copy-photos.mjs
```

Afterwards, on the server, move the id counters past the copied ids and fix
photo URLs that still point at supabase.co:

```sh
docker compose exec -T db psql -U postgres -d postgres <<'SQL'
SELECT setval(pg_get_serial_sequence(t, 'id'), coalesce(m, 1), m IS NOT NULL)
FROM (VALUES ('vogelarten', (SELECT max(id) FROM vogelarten)),
             ('beobachtungen', (SELECT max(id) FROM beobachtungen)),
             ('beobachtung_vogelarten', (SELECT max(id) FROM beobachtung_vogelarten)),
             ('fotos', (SELECT max(id) FROM fotos))) v(t, m);
SQL
docker compose exec -T db psql -U postgres -d postgres \
  -v old_url=https://<project>.supabase.co -v new_url=https://elters-reisen.de/vogelapp-db \
  < after-import.sql
```

`copy-data.mjs` prints old and new row counts per table. Don't add new
observations between the copy and the switch on Vercel, or they stay behind in
the old project. If you do have the old database password, `pg_dump -n public`
of the old database followed by `pg_restore` (inside the db container) is the
simpler route.

## Backups

`backup.sh` writes one database dump and one photo archive per weekday into
`~/vogelapp/backups/` (`db-Mon.dump`, `photos-Mon.tar.gz`, …). Each run
overwrites the file from a week ago, so there are never more than 7 of each.
It runs nightly from **admin's** crontab (`crontab -l`):

```
15 3 * * * /home/admin/vogelapp/backup.sh >> /home/admin/vogelapp/backups/backup.log 2>&1
```

The backups stay on the server: they protect against mistakes and broken
updates, not against losing the VPS. Copy `backups/` somewhere else from time
to time if that matters, and keep a copy of `.env` (e.g. in a password
manager); without it a restore needs new keys and a new key on Vercel.

**Restore** (same image versions):

```sh
cd ~/vogelapp
docker compose stop rest storage
docker compose exec -T db pg_restore -U supabase_admin -d postgres --clean --if-exists < backups/db-Mon.dump
rm -rf volumes/storage && tar -xzf backups/photos-Mon.tar.gz -C volumes
docker compose start rest storage
```

## Maintenance and YunoHost upgrades

- YunoHost upgrades and `yunohost tools regen-conf` only rewrite YunoHost's own
  nginx files. Files in `/etc/nginx/conf.d/<domain>.d/` (where our nginx file
  lives) are included but never touched.
- Keep the Redirect app at `/vogelapp-db`. It is the "public" switch: without
  it, YunoHost's SSO login catches the path and the app gets no data.
- YunoHost backups contain neither the nginx file nor `~/vogelapp`. The nginx
  file is in this repo; the data is covered by `backup.sh`.
- After big YunoHost upgrades, open
  `https://elters-reisen.de/vogelapp-db/storage/v1/status` as a quick check
  (should answer 200 with an empty page).
- Always run `sudo nginx -t` before `sudo systemctl reload nginx`. A broken
  file would otherwise block every nginx reload on the server.
- If the API stops answering after a firewall change, run
  `sudo systemctl restart docker` (`yunohost firewall reload` can wipe Docker's
  network rules).
- To remove everything: delete the nginx file, reload nginx, then
  `docker compose down` in `~/vogelapp`.

## Updating the images

Bump the image tags in `docker-compose.yml` to the ones in Supabase's
official `docker/docker-compose.yml`, run `./backup.sh`, then
`docker compose pull && docker compose up -d`. A major Postgres version
change (17 → 18) needs a dump and restore, not just a new tag.

## Alternative: own subdomain

With access to the DNS zone, a subdomain such as `vogelapp-db.example.com` is
the simpler variant: add an A record for the VPS, `sudo yunohost domain add`
and `sudo yunohost domain cert install` it, set `PUBLIC_URL` to it, and copy
`nginx/vogelapp.conf` (same routing without the `/vogelapp-db` prefix) to
`/etc/nginx/conf.d/<subdomain>.d/`. No Redirect app is needed if the domain
has no SSO-protected apps, otherwise make it public the same way.
