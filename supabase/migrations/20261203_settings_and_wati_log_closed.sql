-- supabase/migrations/20261203_settings_and_wati_log_closed.sql
-- Only the server writes the three settings tables, and only the server reads
-- or writes the WhatsApp conversation log.
--
-- What was open (read in the files on 2026-12-03; run
-- supabase/checks/public_access.sql to see what the live database really has):
--
--   wati_agent_conversation_log
--     20260905_wati_agent_profile.sql creates it and no file turns row level
--     security on for it (the five other wati_agent tables got it in
--     20260904). With the public anon key, which every page of the site
--     carries, anyone could read and delete the summary Camila keeps of each
--     WhatsApp chat: the phone number and what was talked about.
--
--   giftcard_settings, membership_settings
--     008 and 009 gave them
--       "Allow authenticated users to update"  USING (auth.role() = 'authenticated')
--       "Allow authenticated users to insert"  WITH CHECK (auth.role() = 'authenticated')
--     "authenticated" is anyone with an account, and an email is enough to
--     get one. So any customer could rewrite the text, the image and the
--     conditions of the gift card page (the conditions are also printed on
--     every digital gift card, /gift/<token>), and the text and tiers of the
--     membership page.
--
--   site_settings
--     The live table is not the one the migrations build: the app reads flat
--     columns (whatsapp_number, online_discount_percent ...) that 001 does not
--     create, and 20260622 found it with row level security off. If it carries
--     the policies scripts/create-site-settings-table.sql creates,
--       "Allow authenticated update"      FOR UPDATE USING (true)
--       "Allow service role full access"  FOR ALL    USING (true)
--     then both are for everybody, whatever their names say, and turning row
--     level security on (20260622) changed nothing: anyone with the anon key
--     can change the row. That row holds the WhatsApp number the site sends
--     customers to and online_discount_percent, the prepay discount that
--     /api/checkout takes off treatments.
--
-- Why nothing is left open: the app reads and writes these four tables with
-- the service role only, which is not touched here.
--   giftcard_settings    /api/giftcards, /gift/[token]
--   membership_settings  /api/membership
--   site_settings        /api/settings, /api/admin/settings, /api/checkout,
--                        /api/checkout/config, src/lib/settings.ts
--   the log              src/lib/wati-agent/store.ts
-- The admin pages save through those routes (requireAdmin, then the service
-- role), never with the admin's own session.
--
-- What this does, table by table:
--   - turns row level security on (already on unless the live table drifted)
--   - drops the write policies named above, where they exist
--   - takes every write privilege away from anon and authenticated, and for
--     the log the read privilege too (this also removes any column-level
--     grant). So a policy somebody added by hand under another name gives no
--     write either, and running 008, 009 or the script again does not reopen
--     the tables.
-- "Allow service role full access" is not needed by the service role: it
-- bypasses row level security.
--
-- Not touched: reading the three settings tables (public content: their read
-- policies and the SELECT privilege stay as they are), the service role, the
-- SQL editor and the table editor (postgres).
-- One thing changes on purpose: if site_settings has 001's "Admins can manage
-- site settings", that policy no longer lets an admin write with their own
-- session. No code does that. See the end of this file to give it back.
--
-- It is one transaction. If it stops with
--   relation "public.<table>" does not exist
-- nothing was changed: the migration that creates that table was never run
-- (20260905_wati_agent_profile.sql for the log). Run that one first, then
-- this one again.
--
-- Safe to run more than once.

BEGIN;

-- 1. The WhatsApp conversation log: the server only.
ALTER TABLE public.wati_agent_conversation_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL
  ON public.wati_agent_conversation_log
  FROM PUBLIC, anon, authenticated;

-- 2. The gift card page: anyone reads, the server writes.
ALTER TABLE public.giftcard_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated users to update" ON public.giftcard_settings;
DROP POLICY IF EXISTS "Allow authenticated users to insert" ON public.giftcard_settings;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.giftcard_settings
  FROM PUBLIC, anon, authenticated;

-- 3. The membership page: anyone reads, the server writes.
ALTER TABLE public.membership_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated users to update" ON public.membership_settings;
DROP POLICY IF EXISTS "Allow authenticated users to insert" ON public.membership_settings;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.membership_settings
  FROM PUBLIC, anon, authenticated;

-- 4. The site settings (phones, WhatsApp number, hours, prepay discount):
--    anyone reads, the server writes.
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated update" ON public.site_settings;
DROP POLICY IF EXISTS "Allow service role full access" ON public.site_settings;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.site_settings
  FROM PUBLIC, anon, authenticated;

COMMIT;

-- ---------------------------------------------------------------------------
-- AFTER RUNNING IT, CHECK:
--
-- a) Run supabase/checks/public_access.sql (read only; set the editor's row
--    limit to "No limit"). Expect:
--      giftcard_settings, membership_settings, site_settings
--                     verdict "3 READ", detail "row level security on |
--                     anon: SELECT=anyone | authenticated: SELECT=anyone":
--                     SELECT is the only word after either role. Under each
--                     table, its read policy (FOR SELECT ... => anyone); under
--                     site_settings perhaps also 001's "Admins can manage site
--                     settings" (FOR ALL ... => staff). Any other policy still
--                     listed as FOR UPDATE, FOR INSERT or FOR ALL was added by
--                     hand under another name: it can no longer write (the
--                     privilege is gone), but a FOR ALL one still decides who
--                     may read.
--      wati_agent_conversation_log
--                     no row of its own; its name is in the detail of the row
--                     "<n> tables with row level security on and no policy"
--                     (verdict "5 CLOSED").
--      nothing else   no row at all with verdict "1 OPEN" or "2 WRITE". By
--                     the files there is none once this and
--                     20261203_profiles_no_self_update.sql have run, so a row
--                     that remains is something the live database has and the
--                     files do not: read its detail.
--
-- b) In the app:
--      - The gift card page and the membership page show their text and
--        images as before.
--      - In /admin, a save still works on each of: /admin/giftcards/settings,
--        /admin/membresia and /admin/configuracion (change a word, save,
--        reload, change it back).
--      - Camila still answers on WhatsApp, and after a chat ends a new row
--        shows in wati_agent_conversation_log (table editor).
--
-- c) Optional proof, in the SQL editor. It changes nothing: each statement is
--    refused, and the transaction is rolled back either way. Run them one
--    block at a time; expect "ERROR: 42501: permission denied for table ...".
--      BEGIN;
--      SET LOCAL ROLE anon;
--      SELECT count(*) FROM public.wati_agent_conversation_log;
--      ROLLBACK;
--
--      BEGIN;
--      SET LOCAL ROLE authenticated;
--      UPDATE public.site_settings SET updated_at = updated_at;
--      ROLLBACK;
--
-- d) If the check showed any of these open BEFORE this ran, read the rows
--    themselves: nothing records who changed them, and updated_at only moves
--    when an admin page saves, so an old date proves nothing.
--      SELECT whatsapp_number, phone_costa_del_este, phone_san_francisco, email,
--             online_discount_active, online_discount_percent, updated_at
--        FROM public.site_settings;
--      SELECT title_es, image_url, conditions_es, is_active, updated_at
--        FROM public.giftcard_settings;
--      SELECT * FROM public.membership_settings;
--    For the log there is nothing to look at: a read leaves no trace, and a
--    deleted row is gone.
--
-- IF A LATER FEATURE NEEDS AN ADMIN TO SAVE site_settings WITH THEIR OWN
-- SESSION (today none does), give the privilege back to signed-in users and
-- let only an admin through. It rests on profiles.role, so only after
-- 20261203_profiles_no_self_update.sql has run. And only once no other policy
-- on the table says USING (true) for writes: the live table had one, "Enable
-- all for service role", which 20261203_site_settings_open_policy_dropped.sql
-- drops. With it in place, the GRANT below lets every customer write.
--      GRANT UPDATE ON public.site_settings TO authenticated;
--      DROP POLICY IF EXISTS "Admins can manage site settings" ON public.site_settings;
--      CREATE POLICY "Admins can update site settings" ON public.site_settings
--        FOR UPDATE TO authenticated
--        USING (EXISTS (SELECT 1 FROM public.profiles p
--                        WHERE p.id = auth.uid() AND p.role = 'admin'))
--        WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p
--                             WHERE p.id = auth.uid() AND p.role = 'admin'));
