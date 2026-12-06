-- supabase/checks/profiles_access.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- One statement, one result grid: what the live database lets each role do
-- with public.profiles. Run it before and after
-- migrations/20261203_profiles_no_self_update.sql.
--
-- How to read it (section 5 is the answer, the rest says why):
--   1 table        row level security must be ENABLED. If it is DISABLED the
--                  policies below do nothing and the grants alone decide.
--   2 policy       every policy on the table. A policy "FOR UPDATE" or
--                  "FOR ALL" that anon/authenticated/public can use is what
--                  lets a signed-in user change a row.
--   3 table grant  privileges given on the whole table, per role.
--   4 column grant privileges given on single columns (none is normal).
--   5 effective    what anon and authenticated can really do, column by
--                  column, counting table grants, column grants and PUBLIC.
--                  "may UPDATE" must not list role, mindbody_client_id,
--                  gift_card_location_config_id or email.
--   6 trigger      triggers on public.profiles, and triggers on auth.users
--                  that call a function in public (the one that creates the
--                  profile row at sign-up), with who the function runs as.
--   7 constraint   checks and keys, including the list of allowed roles.
WITH t AS (
  SELECT c.oid, c.relrowsecurity, c.relforcerowsecurity, c.relacl, c.relowner
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'profiles'
),
api_roles AS (
  SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
),
cols AS (
  SELECT a.attname, a.attnum, a.attacl
  FROM pg_attribute a
  JOIN t ON a.attrelid = t.oid
  WHERE a.attnum > 0 AND NOT a.attisdropped
)
SELECT section, item, detail
FROM (
  SELECT 1 AS ord, '1 table' AS section, 'public.profiles' AS item,
         'row level security ' ||
         CASE WHEN t.relrowsecurity THEN 'ENABLED' ELSE 'DISABLED' END ||
         CASE WHEN t.relforcerowsecurity THEN ' (forced on the owner too)' ELSE '' END ||
         ', owner ' || pg_get_userbyid(t.relowner) AS detail
  FROM t

  UNION ALL
  SELECT 2, '2 policy', p.policyname::text,
         format('%s FOR %s TO %s USING (%s) WITH CHECK (%s)',
                p.permissive, p.cmd, array_to_string(p.roles, ', '),
                coalesce(p.qual, '-'), coalesce(p.with_check, '-'))
  FROM pg_policies p
  WHERE p.schemaname = 'public' AND p.tablename = 'profiles'

  UNION ALL
  SELECT 3, '3 table grant', g.grantee,
         string_agg(g.privilege_type, ', ' ORDER BY g.privilege_type)
  FROM (
    SELECT coalesce(r.rolname::text, 'PUBLIC') AS grantee, x.privilege_type
    FROM t
    CROSS JOIN LATERAL aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) x
    LEFT JOIN pg_roles r ON r.oid = x.grantee
  ) g
  GROUP BY g.grantee

  UNION ALL
  SELECT 4, '4 column grant', g.attname || ' to ' || g.grantee,
         string_agg(g.privilege_type, ', ' ORDER BY g.privilege_type)
  FROM (
    SELECT cols.attname::text AS attname,
           coalesce(r.rolname::text, 'PUBLIC') AS grantee, x.privilege_type
    FROM cols
    CROSS JOIN LATERAL aclexplode(cols.attacl) x
    LEFT JOIN pg_roles r ON r.oid = x.grantee
  ) g
  GROUP BY g.attname, g.grantee

  UNION ALL
  SELECT 5, '5 effective', ar.rolname || ' may ' || priv.name,
         coalesce(
           string_agg(cols.attname::text, ', ' ORDER BY cols.attnum)
             FILTER (WHERE has_column_privilege(ar.rolname, t.oid, cols.attnum, priv.name)),
           'no column')
  FROM t
  CROSS JOIN api_roles ar
  CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE')) AS priv(name)
  CROSS JOIN cols
  GROUP BY ar.rolname, priv.name

  UNION ALL
  SELECT 5, '5 effective', ar.rolname || ' may DELETE rows',
         CASE WHEN has_table_privilege(ar.rolname, t.oid, 'DELETE') THEN 'yes' ELSE 'no' END
  FROM t
  CROSS JOIN api_roles ar

  UNION ALL
  SELECT 6, '6 trigger', tg.tgname::text || ' on ' || tg.tgrelid::regclass::text,
         pg_get_triggerdef(tg.oid) ||
         ' | ' || CASE tg.tgenabled WHEN 'D' THEN 'DISABLED' ELSE 'enabled' END ||
         ' | function runs as ' ||
         CASE WHEN pr.prosecdef THEN 'its owner ' || pg_get_userbyid(pr.proowner) || ' (SECURITY DEFINER)'
              ELSE 'the caller (SECURITY INVOKER)' END
  FROM pg_trigger tg
  JOIN pg_proc pr ON pr.oid = tg.tgfoid
  JOIN pg_class tc ON tc.oid = tg.tgrelid
  JOIN pg_namespace tn ON tn.oid = tc.relnamespace
  WHERE NOT tg.tgisinternal
    AND (
      (tn.nspname = 'public' AND tc.relname = 'profiles')
      OR (tn.nspname = 'auth' AND tc.relname = 'users'
          AND pr.pronamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public'))
    )

  UNION ALL
  SELECT 7, '7 constraint', con.conname::text, pg_get_constraintdef(con.oid)
  FROM pg_constraint con
  JOIN t ON con.conrelid = t.oid
) AS report
ORDER BY ord, item;


-- ---------------------------------------------------------------------------
-- Second query, also READ ONLY. Run it on its own (select only these lines):
-- who holds a staff role today, and when the row last changed. If the update
-- policy was open, this is where a self-promoted account would show up. Every
-- address here should be one you gave access to.
-- ---------------------------------------------------------------------------
-- SELECT p.role, p.email, p.gift_card_location_config_id, p.created_at, p.updated_at
-- FROM public.profiles p
-- WHERE p.role IS DISTINCT FROM 'user'
-- ORDER BY p.role, p.updated_at DESC;
