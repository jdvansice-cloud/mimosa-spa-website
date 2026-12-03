-- supabase/checks/other_schemas.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- One statement, one result grid.
--
-- checks/public_access.sql looks at schema `public` only. This one looks at
-- what it leaves out:
--   - every OTHER schema of yours in the database (anything that is not
--     `public` and not one of Supabase's own): its tables, views, policies
--     and functions, and what somebody holding only the public anon key (role
--     `anon`) or signed in as any customer (role `authenticated`) can reach
--   - the storage buckets, and which of them are public
--
-- Why it exists: on 2026-12-03 the API answered that it offers three schemas,
-- `public`, `graphql_public` and `gastos`. `gastos` is created by no file in
-- this repository (it belongs to another app in the same project), and a
-- storage policy for the bucket `gastos-receipts` relies on a function of
-- it, gastos.is_staff().
--
-- The worst rows come first. `verdict` is one of:
--   0 API               which schemas the API offers, if the database knows
--   0 SCHEMA            one row per schema looked at, and whether anon or a
--                       signed-in user may use it at all
--   1 OPEN              a table with row level security OFF, a materialized
--                       view, or a view that runs with its owner's rights,
--                       that anon or a signed-in user holds a privilege on:
--                       nothing stands between the API and the rows
--   2 READ ITS POLICIES a table with row level security on, a privilege and
--                       at least one policy: its policies follow it, one row
--                       each, with their full text. Who gets through is what
--                       USING / WITH CHECK say; this check does not judge it
--   2 RUNS AS OWNER     a SECURITY DEFINER function anon or a signed-in user
--                       may call: it skips row level security. Normal for a
--                       small "is this user staff?" helper; read its body
--   3 FOLLOWS ITS TABLES  a security_invoker view, or a function that runs as
--                       its caller: the rules of the tables it touches apply
--   4 PUBLIC BUCKET     anyone who has a file's link reads it, with no policy
--                       asked. Right for site images, wrong for receipts
--   5 CLOSED            row level security on and no policy, or no privilege
--                       for either role, or a schema neither role may use
--   5 PRIVATE BUCKET    reading goes through the policies on storage.objects
--                       (listed by checks/public_access.sql)
-- A privilege is listed only when the role may also use the schema.

WITH sch AS (
  SELECT n.oid,
         n.nspname AS name,
         has_schema_privilege('anon', n.oid, 'USAGE') AS anon_usage,
         has_schema_privilege('authenticated', n.oid, 'USAGE') AS auth_usage
  FROM pg_namespace n
  WHERE n.nspname !~ '^pg_'
    AND n.nspname NOT IN (
      'information_schema', 'public',
      -- Supabase's own
      'auth', 'storage', 'extensions', 'graphql', 'graphql_public', 'realtime',
      '_realtime', 'vault', 'pgsodium', 'pgsodium_masks', 'net', 'cron',
      'pgbouncer', 'supabase_functions', 'supabase_migrations', '_analytics',
      '_supavisor', 'pgmq', 'pgtle', 'tiger', 'tiger_data', 'topology'
    )
),
verbs(ord, verb) AS (
  VALUES (1, 'SELECT'), (2, 'INSERT'), (3, 'UPDATE'), (4, 'DELETE')
),
rel AS (
  SELECT c.oid,
         s.name AS schema,
         s.name || '.' || c.relname AS name,
         c.relname,
         c.relkind,
         c.relrowsecurity AS rls,
         EXISTS (
           SELECT 1 FROM unnest(coalesce(c.reloptions, '{}'::text[])) o
           WHERE lower(o) IN ('security_invoker=true', 'security_invoker=on', 'security_invoker=1')
         ) AS invoker,
         CASE WHEN s.anon_usage THEN (
           SELECT string_agg(v.verb, ', ' ORDER BY v.ord) FROM verbs v
           WHERE CASE WHEN v.verb = 'DELETE' THEN has_table_privilege('anon', c.oid, 'DELETE')
                      ELSE has_any_column_privilege('anon', c.oid, v.verb) END
         ) END AS anon_privs,
         CASE WHEN s.auth_usage THEN (
           SELECT string_agg(v.verb, ', ' ORDER BY v.ord) FROM verbs v
           WHERE CASE WHEN v.verb = 'DELETE' THEN has_table_privilege('authenticated', c.oid, 'DELETE')
                      ELSE has_any_column_privilege('authenticated', c.oid, v.verb) END
         ) END AS auth_privs,
         EXISTS (
           SELECT 1 FROM pg_policy p
           WHERE p.polrelid = c.oid
             AND (p.polroles = '{0}'::oid[]
                  OR EXISTS (SELECT 1 FROM pg_roles r
                             WHERE r.oid = ANY (p.polroles) AND r.rolname IN ('anon', 'authenticated')))
         ) AS has_api_policy
  FROM pg_class c
  JOIN sch s ON s.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm')
),
rel_verdict AS (
  SELECT r.*,
         (r.anon_privs IS NOT NULL OR r.auth_privs IS NOT NULL) AS reachable,
         CASE
           WHEN r.anon_privs IS NULL AND r.auth_privs IS NULL THEN '5 CLOSED'
           WHEN r.relkind = 'm' THEN '1 OPEN'
           WHEN r.relkind = 'v' AND NOT r.invoker THEN '1 OPEN'
           WHEN r.relkind = 'v' THEN '3 FOLLOWS ITS TABLES'
           WHEN NOT r.rls THEN '1 OPEN'
           WHEN r.has_api_policy THEN '2 READ ITS POLICIES'
           ELSE '5 CLOSED'
         END AS verdict
  FROM rel r
),
fn AS (
  SELECT s.name || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name,
         p.prosecdef,
         pg_get_userbyid(p.proowner) AS owner,
         nullif(concat_ws(', ',
           CASE WHEN s.anon_usage AND has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'anon' END,
           CASE WHEN s.auth_usage AND has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'authenticated' END
         ), '') AS callers,
         left(btrim(regexp_replace(coalesce(nullif(p.prosrc, ''), '(body not kept as text)'), '\s+', ' ', 'g')), 400) AS body
  FROM pg_proc p
  JOIN sch s ON s.oid = p.pronamespace
  WHERE p.prokind IN ('f', 'p')
    AND p.prorettype <> 'pg_catalog.trigger'::regtype
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
)

SELECT verdict, object, kind, detail
FROM (
  -- which schemas the API offers, when the database holds the setting
  SELECT '0 API' AS verdict,
         'schemas the API offers' AS object,
         'setting' AS kind,
         coalesce(
           (SELECT split_part(cfg, '=', 2)
            FROM pg_roles r, unnest(r.rolconfig) AS cfg
            WHERE r.rolname = 'authenticator' AND cfg LIKE 'pgrst.db_schemas=%'
            LIMIT 1),
           'not kept in the database: see Settings > API > Exposed schemas in the dashboard'
         ) AS detail,
         '' AS sort_name, 0 AS sort_sub

  UNION ALL
  SELECT '0 SCHEMA', s.name, 'schema',
         'anon may use it: ' || CASE WHEN s.anon_usage THEN 'YES' ELSE 'no' END
         || ' | signed-in may use it: ' || CASE WHEN s.auth_usage THEN 'YES' ELSE 'no' END
         || ' | ' || (SELECT count(*) FROM rel r WHERE r.schema = s.name) || ' tables and views, '
         || (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = s.oid) || ' functions',
         s.name, 0
  FROM sch s

  UNION ALL
  SELECT r.verdict, r.name,
         CASE r.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'matview' ELSE 'table' END,
         CASE r.relkind
           WHEN 'v' THEN CASE WHEN r.invoker THEN 'security_invoker: the rules of its tables apply'
                              ELSE 'runs with its OWNER''s rights: row level security of its tables is skipped' END
           WHEN 'm' THEN 'a materialized view has no row level security'
           ELSE 'row level security ' || CASE WHEN r.rls THEN 'on' ELSE 'OFF' END
         END
         || ' | anon: ' || coalesce(r.anon_privs, 'nothing')
         || ' | signed-in: ' || coalesce(r.auth_privs, 'nothing'),
         r.name, 0
  FROM rel_verdict r

  UNION ALL
  SELECT r.verdict, r.name || ' / ' || p.policyname, 'policy',
         p.permissive || ' FOR ' || p.cmd || ' TO ' || array_to_string(p.roles, ', ')
         || ' USING (' || coalesce(regexp_replace(p.qual, '\s+', ' ', 'g'), '-') || ')'
         || ' WITH CHECK (' || coalesce(regexp_replace(p.with_check, '\s+', ' ', 'g'), '-') || ')',
         r.name, 1
  FROM rel_verdict r
  JOIN pg_policies p ON p.schemaname = r.schema AND p.tablename = r.relname

  UNION ALL
  SELECT CASE WHEN f.callers IS NULL THEN '5 CLOSED'
              WHEN f.prosecdef THEN '2 RUNS AS OWNER'
              ELSE '3 FOLLOWS ITS TABLES' END,
         f.name, 'function',
         CASE WHEN f.prosecdef THEN 'SECURITY DEFINER, owner ' || f.owner ELSE 'runs as its caller' END
         || ' | callable by: ' || coalesce(f.callers, 'neither anon nor signed-in')
         || ' | body: ' || f.body,
         f.name, 0
  FROM fn f

  UNION ALL
  SELECT CASE WHEN b.public THEN '4 PUBLIC BUCKET' ELSE '5 PRIVATE BUCKET' END,
         'bucket ' || b.id, 'bucket',
         CASE WHEN b.public THEN 'public: anyone who has a file''s link reads it, no policy asked'
              ELSE 'private: reading goes through the policies on storage.objects' END
         || ' | size limit: ' || coalesce(b.file_size_limit::text, 'none')
         || ' | file types: ' || coalesce(array_to_string(b.allowed_mime_types, ', '), 'any'),
         'bucket ' || b.id, 0
  FROM storage.buckets b
) rows
ORDER BY verdict, sort_name, sort_sub, object;
