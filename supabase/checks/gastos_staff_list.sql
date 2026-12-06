-- supabase/checks/gastos_staff_list.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- One statement, one result grid. No name and no email address is in it.
--
-- The expenses app (schema `gastos`, another app in this same Supabase
-- project) and the spa site share one list of accounts: every customer who
-- signs up on the site is also a signed-in user for the expenses app. The run
-- of checks/other_schemas.sql on 2026-12-03 showed that every table of gastos
-- lets a signed-in user through only if that user has a row in
-- gastos.user_roles (that is what gastos.is_staff(), has_role() and
-- can_access_location() look at), and that no policy lets anybody add or
-- change a row there through the API.
--
-- So the whole of gastos is as safe as that one list. This check says how
-- many accounts are on it, and shows everything in the database that could put
-- somebody on it: what runs when an account is created, the triggers of
-- gastos, and every function whose text mentions user_roles.
-- checks/other_schemas.sql leaves trigger functions out, because nobody can
-- call one; this is where they are listed.
--
-- `what` is one of:
--   0 WRITES THE STAFF LIST  a function whose text inserts into, updates or
--                            deletes from user_roles. Read its body: who can
--                            make it run, and for which account? None is the
--                            expected answer when roles are given by hand.
--   1 PEOPLE                 how many accounts can sign in, how many of them
--                            are on the list, and how many hold each role. If
--                            the second number is close to the first, signing
--                            up is enough to get in.
--   2 RUNS AT SIGN-UP        a function a trigger on auth.users calls. The
--                            spa's own public.handle_new_user() is expected
--                            here; its body must touch public.profiles only.
--   3 TRIGGER IN GASTOS      a trigger function of gastos, or one attached to
--                            a table of gastos, with the tables it fires on.
--   4 READS THE STAFF LIST   a function that only looks at user_roles (the
--                            three helpers the policies call). "settings"
--                            shows whether it fixes its search_path: its text
--                            names user_roles without the schema.
-- The search for "writes" reads the function's text, so it does not see a
-- statement built as a string at run time.

WITH fn AS (
  SELECT p.oid,
         n.nspname AS schema,
         n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name,
         CASE WHEN p.prosecdef THEN 'SECURITY DEFINER, owner ' || pg_get_userbyid(p.proowner)
              ELSE 'runs as its caller' END
           || ' | settings: ' || coalesce(array_to_string(p.proconfig, ', '), 'none') AS how,
         p.prorettype = 'pg_catalog.trigger'::regtype AS is_trigger,
         left(btrim(regexp_replace(coalesce(nullif(p.prosrc, ''), '(body not kept as text)'), '\s+', ' ', 'g')), 700) AS body,
         coalesce(p.prosrc ~* 'user_roles', false) AS mentions_roles,
         coalesce(p.prosrc ~* '(insert\s+into|merge\s+into|update|delete\s+from)\s+(only\s+)?("?gastos"?\.)?"?user_roles', false) AS writes_roles
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname !~ '^pg_'
    AND n.nspname <> 'information_schema'
    AND p.prokind IN ('f', 'p')
),
trg AS (
  SELECT t.tgfoid,
         ns.nspname AS table_schema,
         c.relname AS table_name,
         ns.nspname || '.' || c.relname
           || ' [' || coalesce(substring(pg_get_triggerdef(t.oid) from '((?:BEFORE|AFTER|INSTEAD OF) .*?) ON '), '?')
           || CASE WHEN t.tgenabled = 'D' THEN ', DISABLED' ELSE '' END || ']' AS fires
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace ns ON ns.oid = c.relnamespace
  WHERE NOT t.tgisinternal
),
fn_trg AS (
  SELECT f.oid,
         coalesce(bool_or(t.table_schema = 'auth' AND t.table_name = 'users'), false) AS at_signup,
         coalesce(bool_or(t.table_schema = 'gastos'), false) AS on_gastos,
         string_agg(t.fires, ', ' ORDER BY t.fires) AS fires
  FROM fn f
  LEFT JOIN trg t ON t.tgfoid = f.oid
  GROUP BY f.oid
)

SELECT what, object, detail
FROM (
  SELECT '1 PEOPLE' AS what,
         'accounts' AS object,
         (SELECT count(*) FROM auth.users)
           || ' accounts can sign in to this project (the spa''s customers and the expenses app''s users are one list) | '
           || (SELECT count(DISTINCT user_id) FROM gastos.user_roles)
           || ' of them have a row in gastos.user_roles' AS detail,
         '' AS sort_name

  UNION ALL
  SELECT '1 PEOPLE',
         'role ' || r.role::text,
         count(DISTINCT r.user_id) || ' account(s) | '
           || count(*) FILTER (WHERE r.location_id IS NULL) || ' row(s) for every location, '
           || count(*) FILTER (WHERE r.location_id IS NOT NULL) || ' row(s) for one location',
         'role ' || r.role::text
  FROM gastos.user_roles r
  GROUP BY r.role

  UNION ALL
  SELECT CASE WHEN f.writes_roles THEN '0 WRITES THE STAFF LIST'
              WHEN ft.at_signup THEN '2 RUNS AT SIGN-UP'
              WHEN ft.on_gastos OR (f.is_trigger AND f.schema = 'gastos') THEN '3 TRIGGER IN GASTOS'
              ELSE '4 READS THE STAFF LIST' END,
         f.name,
         f.how
           || ' | fires on: ' || coalesce(ft.fires, CASE WHEN f.is_trigger THEN 'nothing (attached to no table)' ELSE 'not a trigger' END)
           || ' | body: ' || f.body,
         f.name
  FROM fn f
  JOIN fn_trg ft ON ft.oid = f.oid
  WHERE f.mentions_roles
     OR ft.at_signup
     OR ft.on_gastos
     OR (f.is_trigger AND f.schema = 'gastos')
) rows
ORDER BY what, sort_name;

-- ---------------------------------------------------------------------------
-- Second query, also READ ONLY. Run it on its own (select only these lines,
-- without the two dashes): who is on the list. Every address should be one
-- you gave access to the expenses app; an address you do not know, or a
-- customer's, is somebody who can read the expenses.
-- ---------------------------------------------------------------------------
-- SELECT coalesce(u.email, '(account deleted) ' || r.user_id) AS who,
--        r.role,
--        CASE WHEN r.location_id IS NULL THEN 'every location' ELSE 'one location' END AS scope,
--        u.created_at::date AS account_created,
--        u.last_sign_in_at::date AS last_sign_in
-- FROM gastos.user_roles r
-- LEFT JOIN auth.users u ON u.id = r.user_id
-- ORDER BY r.role::text, 1;
