// One-off: copies every file of the "fotos" bucket from managed Supabase to
// the self-hosted storage, and creates the bucket there if needed.
//
// Run from the repo root (it uses the app's own @supabase/supabase-js):
//   OLD_URL=https://xxxx.supabase.co OLD_SERVICE_KEY=... \
//   NEW_URL=https://db.example.com    NEW_SERVICE_KEY=... \
//   node deploy/vps/copy-photos.mjs
import { createClient } from "@supabase/supabase-js";

const BUCKET = "fotos";
const { OLD_URL, OLD_SERVICE_KEY, NEW_URL, NEW_SERVICE_KEY } = process.env;
if (!OLD_URL || !OLD_SERVICE_KEY || !NEW_URL || !NEW_SERVICE_KEY) {
  console.error("OLD_URL, OLD_SERVICE_KEY, NEW_URL and NEW_SERVICE_KEY must be set.");
  process.exit(1);
}

const alt = createClient(OLD_URL, OLD_SERVICE_KEY).storage;
const neu = createClient(NEW_URL, NEW_SERVICE_KEY).storage;

const { error: bucketError } = await neu.createBucket(BUCKET, { public: true });
if (bucketError && !/already exists/i.test(bucketError.message)) throw bucketError;

// Lists all file paths below `prefix`. Folders come back as entries without id.
async function listeDateien(prefix) {
  const pfade = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await alt.from(BUCKET).list(prefix, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    for (const eintrag of data) {
      const pfad = prefix ? `${prefix}/${eintrag.name}` : eintrag.name;
      if (eintrag.id) pfade.push(pfad);
      else pfade.push(...(await listeDateien(pfad)));
    }
    if (data.length < 100) break;
  }
  return pfade;
}

const pfade = await listeDateien("");
console.log(`${pfade.length} files to copy`);

for (const pfad of pfade) {
  const { data, error } = await alt.from(BUCKET).download(pfad);
  if (error) throw error;
  const { error: uploadError } = await neu.from(BUCKET).upload(pfad, data, { upsert: true, contentType: data.type });
  if (uploadError) throw uploadError;
  console.log(`copied ${pfad}`);
}
console.log("done");
