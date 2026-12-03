-- supabase/migrations/20261203_profiles_no_self_update.sql
-- A signed-in user can no longer write to public.profiles, their own row
-- included. Reading their own row stays as it is.
--
-- The hole (read in the files on 2026-12-03; run checks/profiles_access.sql to
-- see what the live database really has):
--   001_initial_schema.sql made the policy
--     "Users can update own profile" FOR UPDATE USING (auth.uid() = id)
--   with no limit on the columns, and Supabase gives the `authenticated` role
--   UPDATE on every table in public. So anyone with an account (an email is
--   enough to get one) could send, with the public anon key and their own
--   session, PATCH /rest/v1/profiles?id=eq.<their own id> and set
--     role = 'admin'                       the admin area (src/proxy.ts,
--                                          requireAdmin) and every
--                                          "Admins can ..." policy
--     mindbody_client_id = <any client>    the portal's ownership check
--                                          (src/lib/portal/ownClient.ts)
--                                          takes them for that client
--     gift_card_location_config_id = NULL  a one-location admin becomes a
--                                          full admin
--     email = <somebody else's>            the row that the WhatsApp sign-in
--                                          and "update profiles set role ...
--                                          where email = ..." go by
--
-- Why nothing is left open: the app never writes profiles with the user's
-- session. Every write uses the service role (verify-otp, save-profile,
-- link-account, whatsapp/verify, the [locale] magic-link callback), and the
-- service role is not touched here. The one exception is the old callback
-- without a locale, src/app/portal/auth/callback/route.ts, which sets
-- mindbody_client_id from the ?clientId= in its URL: that is the hole itself,
-- it will now be refused (the route logs it and carries on), and the locale
-- routing in src/proxy.ts answers /portal/auth/callback with a redirect to
-- /es/portal/auth/callback before that route can run.
--
-- What this does:
--   1. turns row level security on (already on unless the live table drifted,
--      as site_settings had: see 20260622_site_settings_rls.sql)
--   2. makes sure "read your own row" exists, so step 1 can lock nobody out:
--      /admin reads the caller's role with the caller's own session
--   3. drops the update policy
--   4. takes every write privilege on the table away from anon and
--      authenticated (this also removes any column-level grant)
-- Step 3 or step 4 alone closes the hole. Both, so that running 001 or
-- schema.sql again (they would create the policy again) does not reopen it,
-- and so that a policy somebody added by hand under another name gives no
-- write either.
--
-- Not touched: the service role (it bypasses row level security and keeps its
-- own grants), the SQL editor and the table editor (postgres),
-- handle_new_user() that creates the row at sign-up, the updated_at trigger,
-- and SELECT for every role.
--
-- Safe to run more than once.

BEGIN;

-- 1. Row level security on.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 2. "Read your own row" exists.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'profiles'
      AND policyname = 'Users can view own profile'
  ) THEN
    CREATE POLICY "Users can view own profile" ON public.profiles
      FOR SELECT USING (auth.uid() = id);
  END IF;
END $$;

-- 3. No "update your own row".
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;

-- 4. No write privilege for the two roles the public API uses.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.profiles
  FROM PUBLIC, anon, authenticated;

COMMIT;

-- ---------------------------------------------------------------------------
-- AFTER RUNNING IT, CHECK:
--
-- a) Run supabase/checks/profiles_access.sql (read only). Expect:
--      1 table        row level security ENABLED
--      2 policy       no row that says FOR UPDATE, FOR INSERT, FOR DELETE or
--                     FOR ALL. If one is still listed it was added by hand
--                     under another name: it can no longer write (step 4),
--                     but read its USING text, and if it is FOR ALL it still
--                     decides who may READ rows.
--      3 table grant  anon and authenticated show SELECT and nothing that
--                     writes (MAINTAIN, listed on Postgres 17 and later, is
--                     vacuum/analyze: no data access, and the API cannot use it)
--      5 effective    "anon may UPDATE", "anon may INSERT",
--                     "authenticated may UPDATE", "authenticated may INSERT"
--                     all say "no column"; both "may DELETE rows" say "no";
--                     "authenticated may SELECT" still lists the columns.
--
-- b) In the app, with real accounts:
--      - /admin/login with an admin account still gets in (the role is read
--        with the user's own session: needs SELECT, which is untouched).
--      - A portal sign-in by email code and one by WhatsApp code still land on
--        /es/portal with the client's name and visits (the link is written by
--        the service role).
--      - A brand-new email signing in still gets a profiles row (created by
--        handle_new_user at sign-up).
--
-- c) Optional proof, in the SQL editor. It changes nothing: the statement is
--    refused, and the transaction is rolled back either way. Put any real
--    profiles.id in both places. Expect
--    "ERROR: 42501: permission denied for table profiles".
--      BEGIN;
--      SET LOCAL ROLE authenticated;
--      SELECT set_config('request.jwt.claims',
--        '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000000"}', true);
--      UPDATE public.profiles SET full_name = full_name
--       WHERE id = '00000000-0000-0000-0000-000000000000';
--      ROLLBACK;
--
-- d) If check a) showed the hole was open before this ran, look at who holds a
--    staff role (second query in checks/profiles_access.sql): every address
--    should be one you gave access to. To demote one:
--      UPDATE public.profiles SET role = 'user' WHERE email = '...';
--
-- IF A FLOW LATER NEEDS A USER TO CHANGE THEIR OWN NAME, open that one column
-- and nothing else (never role, mindbody_client_id,
-- gift_card_location_config_id, email or id):
--      GRANT UPDATE (full_name) ON public.profiles TO authenticated;
--      CREATE POLICY "Users can update own name" ON public.profiles
--        FOR UPDATE TO authenticated
--        USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
