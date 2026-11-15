// One-off: copies all rows of the app tables from the old Supabase project to
// the self-hosted server through the REST APIs, keeping the original ids.
// Used because there was no database password for pg_dump. Run after
// schema.sql, on an empty database. Afterwards reset the id sequences
// (see README).
//
//   OLD_URL=https://xxxx.supabase.co OLD_KEY=... \
//   NEW_URL=https://elters-reisen.de/vogelapp-db NEW_SERVICE_KEY=... \
//   node deploy/vps/copy-data.mjs
//
// OLD_KEY can be the anon key: all tables are publicly readable.
const TABLES = ["vogelarten", "beobachtungen", "beobachtung_vogelarten", "fotos"]; // FK order
const PAGE = 1000; // PostgREST's max rows per request

const { OLD_URL, OLD_KEY, NEW_URL, NEW_SERVICE_KEY } = process.env;
if (!OLD_URL || !OLD_KEY || !NEW_URL || !NEW_SERVICE_KEY) {
  console.error("OLD_URL, OLD_KEY, NEW_URL and NEW_SERVICE_KEY must be set.");
  process.exit(1);
}
const headers = (key) => ({ apikey: key, Authorization: `Bearer ${key}` });

async function count(url, key, table) {
  const res = await fetch(`${url}/rest/v1/${table}?select=id`, {
    method: "HEAD",
    headers: { ...headers(key), Prefer: "count=exact", Range: "0-0" },
  });
  return Number(res.headers.get("content-range")?.split("/")[1]);
}

for (const table of TABLES) {
  const expected = await count(OLD_URL, OLD_KEY, table);
  let copied = 0;
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetch(`${OLD_URL}/rest/v1/${table}?select=*&order=id.asc&limit=${PAGE}&offset=${offset}`, {
      headers: headers(OLD_KEY),
    });
    if (!res.ok) throw new Error(`${table}: read failed ${res.status} ${await res.text()}`);
    const rows = await res.json();
    if (rows.length === 0) break;
    const ins = await fetch(`${NEW_URL}/rest/v1/${table}`, {
      method: "POST",
      headers: { ...headers(NEW_SERVICE_KEY), "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(rows),
    });
    if (!ins.ok) throw new Error(`${table}: insert failed ${ins.status} ${await ins.text()}`);
    copied += rows.length;
  }
  const now = await count(NEW_URL, NEW_SERVICE_KEY, table);
  console.log(`${table}: old ${expected}, copied ${copied}, new ${now}${expected === now ? "" : "  <-- MISMATCH"}`);
}
