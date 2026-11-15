-- Run once after importing the old data (see README.md, step 5).
-- :old_url and :new_url are passed in with psql -v.

-- The API roles need access to the imported tables. Supabase sets these up
-- automatically on managed projects; repeating them is harmless.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

-- Photo rows store the full public URL, which still points at supabase.co.
UPDATE fotos SET url = replace(url, :'old_url', :'new_url');

-- Tell PostgREST about the new tables.
NOTIFY pgrst, 'reload schema';
