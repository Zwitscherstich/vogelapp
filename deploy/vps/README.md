# Moving the database from Supabase to the YunoHost VPS

The app only uses Supabase's database (through its REST API) and photo
storage. This folder runs just those parts in Docker on the VPS: Postgres,
PostgREST and the storage API. The app code stays the same: it keeps using
`@supabase/supabase-js`, and only `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY` change on Vercel.

```
browser ──https──▶ YunoHost nginx (db.example.com, Let's Encrypt)
                     ├─ /rest/v1/    ─▶ 127.0.0.1:8431  PostgREST ─┐
                     └─ /storage/v1/ ─▶ 127.0.0.1:8432  storage  ──┴─▶ Postgres
```

The containers only listen on 127.0.0.1, so nothing is reachable from outside
except through YunoHost's nginx. RAM use is roughly 300–500 MB.

Below, `db.example.com` stands for the subdomain you choose.

**Current setup (path variant, no own subdomain):** the API lives at
`https://elters-reisen.de/vogelapp-db`. Differences to the steps below:

- No DNS entry and no `yunohost domain add`. Instead the YunoHost **Redirect**
  app is installed at `elters-reisen.de/vogelapp-db` with visitor access. It
  only makes the path public (otherwise YunoHost's SSO login catches it).
- `.env`: `PUBLIC_URL=https://elters-reisen.de/vogelapp-db`.
- nginx: use `nginx/vogelapp-path.conf` and copy it to
  `/etc/nginx/conf.d/elters-reisen.de.d/vogelapp-path.conf`. It routes
  `/vogelapp-db/rest/v1/` and `/vogelapp-db/storage/v1/`, allows 50 MB uploads
  and adds the CORS headers the storage API doesn't send itself.
- The files live in `/home/admin/vogelapp` instead of `/opt/vogelapp`.
- On Vercel: `NEXT_PUBLIC_SUPABASE_URL=https://elters-reisen.de/vogelapp-db`.
- Data was copied without pg_dump (no database password for the old project):
  `schema.sql` creates tables, policies and the `fotos` bucket, then
  `copy-data.mjs` copies all rows through the REST APIs with their ids, then
  the id sequences are set to `max(id)` with `setval(...)`. Step 5 below is
  the pg_dump way for when the password is available.

## 1. Check the server

```sh
yunohost --version; cat /etc/debian_version; free -h; df -h /; docker --version
```

If Docker is missing, install it from Docker's repository
(https://docs.docker.com/engine/install/debian/). It works next to YunoHost.
One known quirk: `yunohost firewall reload` can wipe Docker's network rules.
If the API stops answering after a firewall change, run
`systemctl restart docker`.

## 2. Add the subdomain in YunoHost

1. Point a DNS A record (and AAAA if you use IPv6) for `db.example.com` at the VPS.
2. Then run:
   ```sh
   yunohost domain add db.example.com
   yunohost domain cert install db.example.com
   ```

## 3. Start the containers

```sh
sudo mkdir -p /opt/vogelapp && sudo cp -r deploy/vps/. /opt/vogelapp/   # from a checkout of this repo
cd /opt/vogelapp
cp .env.example .env
node generate-keys.mjs        # paste the four lines into .env
nano .env                     # set PUBLIC_URL=https://db.example.com
chmod 600 .env
docker compose up -d
docker compose ps             # all three should be "running"/"healthy"
```

If Node isn't installed on the VPS, run `generate-keys.mjs` on your own
machine and paste the output.

## 4. Hook it into nginx

```sh
sudo cp nginx/vogelapp.conf /etc/nginx/conf.d/db.example.com.d/vogelapp.conf
sudo nginx -t && sudo systemctl reload nginx
curl https://db.example.com/storage/v1/status    # should answer
```

If you changed `REST_PORT`/`STORAGE_PORT` in `.env`, change them in the nginx file as well.

## 5. Copy the data over

Find the connection string in the Supabase dashboard under **Connect** →
**Session pooler**. The direct connection is IPv6-only, so use the pooler.

```sh
cd /opt/vogelapp
OLD_DB_URL='postgresql://postgres.xxxx:PASSWORD@aws-0-eu-central-1.pooler.supabase.com:5432/postgres'

# Dump the app tables from Supabase (pg_dump runs inside the db container).
docker compose exec -T db pg_dump "$OLD_DB_URL" -n public --no-owner --no-privileges -Fc > old.dump

# Load them into the new database.
docker compose exec -T db pg_restore -U postgres -d postgres --no-owner --no-privileges < old.dump
```

An error saying `schema "public" already exists` is harmless. Then fix the
permissions and the photo URLs:

```sh
docker compose exec -T db psql -U postgres -d postgres \
  -v old_url=https://xxxx.supabase.co -v new_url=https://db.example.com \
  < after-import.sql
```

Check that the row counts match the old project:

```sh
docker compose exec db psql -U postgres -c "select (select count(*) from beobachtungen) b, (select count(*) from beobachtung_vogelarten) bv, (select count(*) from vogelarten) v, (select count(*) from fotos) f;"
```

## 6. Copy the photos

Run this from a checkout of the repo with `npm install` done. It can run on
your own machine. The service keys are the old project's `service_role` key
(Supabase dashboard → Project Settings → API keys) and `SERVICE_ROLE_KEY`
from `.env`.

```sh
OLD_URL=https://xxxx.supabase.co OLD_SERVICE_KEY=... \
NEW_URL=https://db.example.com    NEW_SERVICE_KEY=... \
node deploy/vps/copy-photos.mjs
```

## 7. Test, then switch the app

```sh
ANON=...   # ANON_KEY from .env
curl -s "https://db.example.com/rest/v1/vogelarten?select=name&limit=3" -H "apikey: $ANON" -H "Authorization: Bearer $ANON"
```

To test the real app before switching, run it locally against the new server:
put the new URL and `ANON_KEY` in `.env.local` and run `npm run dev`.

Once that works, set on Vercel (Production):

- `NEXT_PUBLIC_SUPABASE_URL` = `https://db.example.com`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` = `ANON_KEY` from `.env`

Then redeploy. A redeploy is required because `NEXT_PUBLIC_*` values are
built into the app. Don't add new observations between step 5 and the switch,
or they stay behind in Supabase. Leave the Supabase project paused, not
deleted, for a few weeks as a fallback.

## Backups

`backup.sh` writes one database dump and one photo archive per weekday into
`backups/`. Each run overwrites the file from a week ago, so there are never
more than 7 of each. Add it to root's crontab (`sudo crontab -e`):

```
15 3 * * * /opt/vogelapp/backup.sh
```

YunoHost's own backups don't include this folder. If the VPS itself could
die, copy `backups/` somewhere else from time to time.

**Restore** (same image versions):

```sh
cd /opt/vogelapp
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
- YunoHost backups contain neither the nginx file nor this folder (database,
  photos). The nginx file is in this repo; the data is covered by `backup.sh`.
- After big YunoHost upgrades, open
  `https://elters-reisen.de/vogelapp-db/storage/v1/status` as a quick check
  (should answer 200 with an empty page).
- Always run `sudo nginx -t` before `sudo systemctl reload nginx`. A broken
  file would otherwise block every nginx reload on the server.
- To remove everything: delete the nginx file, reload nginx, then
  `docker compose down` here.

## Updating

Bump the image tags in `docker-compose.yml` to the ones in Supabase's
official `docker/docker-compose.yml`, run a backup, then
`docker compose pull && docker compose up -d`. A major Postgres version
change (17 → 18) needs a dump and restore, not just a new tag.
