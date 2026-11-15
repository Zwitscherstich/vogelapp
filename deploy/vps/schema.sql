-- Schema of the Vogeltagebuch database on the self-hosted server.
--
-- Rebuilt from supabase-setup.sql, the migration-*.sql files and the live data
-- of the old Supabase project (read via its REST API, since there was no
-- database password for pg_dump). Differences to supabase-setup.sql:
--   * beobachtungen.land and beobachtungen.kommentar (added by hand back then)
--   * UPDATE/DELETE policies (the app edits and deletes observations)
--   * the public "fotos" storage bucket with upload/delete rights for the app
--
-- Run once on an empty database:
--   docker compose exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < schema.sql

BEGIN;

CREATE TABLE vogelarten (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE beobachtungen (
  id SERIAL PRIMARY KEY,
  datum DATE NOT NULL,
  ort TEXT NOT NULL,
  erstellt_am TIMESTAMPTZ DEFAULT NOW(),
  land TEXT NOT NULL DEFAULT 'D',
  kommentar TEXT
);

CREATE TABLE beobachtung_vogelarten (
  id SERIAL PRIMARY KEY,
  beobachtung_id INTEGER REFERENCES beobachtungen(id) ON DELETE CASCADE,
  vogelart_id INTEGER REFERENCES vogelarten(id) ON DELETE CASCADE
);
CREATE INDEX beobachtung_vogelarten_beobachtung_id_idx ON beobachtung_vogelarten (beobachtung_id);
CREATE INDEX beobachtung_vogelarten_vogelart_id_idx ON beobachtung_vogelarten (vogelart_id);

CREATE TABLE fotos (
  id SERIAL PRIMARY KEY,
  beobachtung_id INTEGER REFERENCES beobachtungen(id) ON DELETE CASCADE,
  url TEXT NOT NULL
);
CREATE INDEX fotos_beobachtung_id_idx ON fotos (beobachtung_id);

-- No login in the app: everyone with the anon key may read and write.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['vogelarten', 'beobachtungen', 'beobachtung_vogelarten', 'fotos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "%s lesen" ON %I FOR SELECT USING (true)', t, t);
    EXECUTE format('CREATE POLICY "%s einfuegen" ON %I FOR INSERT WITH CHECK (true)', t, t);
    EXECUTE format('CREATE POLICY "%s aendern" ON %I FOR UPDATE USING (true) WITH CHECK (true)', t, t);
    EXECUTE format('CREATE POLICY "%s loeschen" ON %I FOR DELETE USING (true)', t, t);
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

-- Photo bucket: public URLs for viewing, upload and delete for the app.
INSERT INTO storage.buckets (id, name, public)
VALUES ('fotos', 'fotos', true)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "fotos lesen" ON storage.objects FOR SELECT USING (bucket_id = 'fotos');
CREATE POLICY "fotos hochladen" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'fotos');
CREATE POLICY "fotos aendern" ON storage.objects FOR UPDATE USING (bucket_id = 'fotos');
CREATE POLICY "fotos loeschen" ON storage.objects FOR DELETE USING (bucket_id = 'fotos');

COMMIT;

NOTIFY pgrst, 'reload schema';
