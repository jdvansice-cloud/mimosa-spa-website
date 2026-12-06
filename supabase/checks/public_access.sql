-- supabase/checks/public_access.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- One statement, one result grid: what somebody holding only the public anon
-- key (role `anon`), or signed in as any customer (role `authenticated`), can
-- reach through the API: every table, view and function in schema `public`,
-- plus the two storage tables whose policies decide who may read and upload
-- files. For public.profiles column by column, see checks/profiles_access.sql.
--
-- The worst rows come first, so a result cut at the editor's row limit still
-- shows what matters; choose "No limit" there to see all of it.
-- `verdict` is one of:
--   1 OPEN            a table with row level security OFF that anon or
--                     authenticated holds a privilege on; or a view that runs
--                     with its owner's rights (not security_invoker), or a
--                     materialized view, that they can select. Nothing checks
--                     the caller. Fix first.
--   2 WRITE           row level security is on, but a policy lets somebody who
--                     is not staff insert, update or delete: anyone, any
--                     signed-in customer, or a customer on "their own" rows.
--                     Read the policy rows under it.
--   2 RUNS AS OWNER   a SECURITY DEFINER function anon or authenticated can
--                     call (POST /rest/v1/rpc/<name>): it does whatever it
--                     does with its owner's rights, whoever calls it.
--   3 READ            somebody who is not staff can read rows. Normal for
--                     site content (promotions, images, settings shown on the
--                     site); wrong for anything about a client or money.
--   4 STAFF           only accounts whose profiles.role passes the policy get
--                     through. Holds only while customers cannot write their
--                     own profiles row (migration 20261203).
--   5 CLOSED          only the service role (the server) gets through: no
--                     policy for anon/authenticated, or no privilege. Tables
--                     with row level security on and no policy at all share
--                     one row, named in `detail`.
--   6 FOLLOWS TABLES  a security_invoker view, or a function that runs as its
--                     caller: the rules of the tables it touches apply.
--                     (Sequences have no such rules: a function that only
--                     takes the next number from one can be called by anyone
--                     listed, which leaves gaps and nothing worse.)
--
-- `kind` is table, policy, view, matview or function. Each policy is listed
-- under its table with its full text and, after "=>", what this query took its
-- condition to mean. That reading is a guess from the text:
--   anyone              the condition is just "true"
--   anyone (some rows)  the condition is about the row, not about who asks
--                       (is_active = true, bucket_id = 'gallery')
--   signed-in           auth.role() = 'authenticated': any customer account
--   own rows            compares a column with auth.uid()
--   staff               looks the caller up in profiles and checks the role
--   service role        auth.role() = 'service_role': never true for a
--                       customer
--   unclear             has an OR, or something this query does not know.
--                       Counted as open until somebody reads it.
--   not for anon or authenticated   the policy names other roles only
-- The policy text is the truth; the reading only sorts the list.
--
-- In a table row, `detail` says per role what each command gets through to:
--   anon: SELECT=anyone | authenticated: SELECT=anyone, UPDATE=signed-in
-- "nothing" means that role reaches no row of that table.
WITH api_roles AS (
  SELECT r.oid, r.rolname::text AS rolname
  FROM pg_roles r
  WHERE r.rolname IN ('anon', 'authenticated')
),
cmds AS (
  SELECT * FROM (VALUES ('SELECT', 1), ('INSERT', 2), ('UPDATE', 3), ('DELETE', 4)) AS v(cmd, cmd_ord)
),
rel AS (
  SELECT c.oid,
         CASE WHEN n.nspname = 'public' THEN c.relname::text
              ELSE n.nspname::text || '.' || c.relname::text END AS name,
         c.relkind, c.relrowsecurity AS rls,
         EXISTS (
           SELECT 1 FROM unnest(coalesce(c.reloptions, '{}'::text[])) o
           WHERE o ~* '^security_invoker=(true|on|1|yes)$'
         ) AS invoker
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE (n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm'))
     OR (n.nspname = 'storage' AND c.relkind = 'r' AND c.relname IN ('objects', 'buckets'))
),
-- Privileges, counting table grants, column grants and PUBLIC.
priv AS (
  SELECT rel.oid, ar.rolname, ar.oid AS role_oid, cmds.cmd, cmds.cmd_ord,
         (has_table_privilege(ar.oid, rel.oid, cmds.cmd)
          OR (cmds.cmd <> 'DELETE' AND has_any_column_privilege(ar.oid, rel.oid, cmds.cmd))) AS can
  FROM rel
  CROSS JOIN api_roles ar
  CROSS JOIN cmds
),
pol AS (
  SELECT p.polrelid AS oid, p.polname::text AS name, p.polpermissive AS permissive, p.polroles,
         (p.polroles = '{0}'::oid[] OR p.polroles && ARRAY(SELECT ar.oid FROM api_roles ar)) AS for_api,
         CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE'
                       WHEN 'd' THEN 'DELETE' ELSE 'ALL' END AS cmd,
         regexp_replace(pg_get_expr(p.polqual, p.polrelid), '\s+', ' ', 'g') AS qual,
         regexp_replace(pg_get_expr(p.polwithcheck, p.polrelid), '\s+', ' ', 'g') AS chk
  FROM pg_policy p
  JOIN rel ON rel.oid = p.polrelid
),
-- What a policy's condition lets through, guessed from its text.
polc AS (
  SELECT pe.*,
         CASE
           WHEN pe.e ~* '\mOR\M' THEN 4
           WHEN pe.e ~* 'auth\.role\(\)[^=]{0,20}=\s*''service_role''' THEN 9
           WHEN pe.e ~* 'profiles' AND pe.e ~* '\mrole\M' THEN 6
           WHEN pe.e ~* 'auth\.role\(\)[^=]{0,20}=\s*''authenticated''' THEN 2
           WHEN pe.e ~* 'auth\.uid\(\)' THEN 5
           WHEN pe.e ~* '^\(*\s*true\s*\)*$' THEN 1
           WHEN pe.e !~* 'auth\.' THEN 3
           ELSE 4
         END AS who_rank
  FROM (SELECT pol.*, coalesce(pol.qual, pol.chk, 'true') AS e FROM pol) pe
),
who_names AS (
  SELECT * FROM (VALUES (0, 'anyone'), (1, 'anyone'), (2, 'signed-in'), (3, 'anyone (some rows)'),
                        (4, 'unclear'), (5, 'own rows'), (6, 'staff'), (9, 'service role')) AS v(who_rank, who)
),
-- Per table, role and command: the widest thing that gets through.
-- anon is never signed in, so "signed-in", "own rows" and "staff" never let it in.
acc AS (
  SELECT priv.oid, priv.rolname, priv.cmd, priv.cmd_ord,
         CASE
           WHEN NOT priv.can THEN NULL
           WHEN NOT rel.rls THEN 0
           ELSE (
             SELECT min(polc.who_rank)
             FROM polc
             WHERE polc.oid = priv.oid
               AND polc.permissive
               AND polc.cmd IN (priv.cmd, 'ALL')
               AND (polc.polroles = '{0}'::oid[] OR priv.role_oid = ANY (polc.polroles))
               AND polc.who_rank <> 9
               AND (priv.rolname <> 'anon' OR polc.who_rank IN (1, 3, 4))
           )
         END AS who_rank
  FROM priv
  JOIN rel ON rel.oid = priv.oid
  WHERE rel.relkind IN ('r', 'p')
),
acc_text AS (
  SELECT a.oid,
         string_agg(a.rolname || ': ' || a.reach, ' | ' ORDER BY a.rolname) AS reach,
         min(a.write_rank) AS write_rank,
         min(a.read_rank) AS read_rank
  FROM (
    SELECT acc.oid, acc.rolname,
           coalesce(string_agg(acc.cmd || '=' || wn.who, ', ' ORDER BY acc.cmd_ord)
                      FILTER (WHERE acc.who_rank IS NOT NULL), 'nothing') AS reach,
           min(acc.who_rank) FILTER (WHERE acc.cmd <> 'SELECT') AS write_rank,
           min(acc.who_rank) FILTER (WHERE acc.cmd = 'SELECT') AS read_rank
    FROM acc
    LEFT JOIN who_names wn ON wn.who_rank = acc.who_rank
    GROUP BY acc.oid, acc.rolname
  ) a
  GROUP BY a.oid
),
tables AS (
  SELECT rel.oid, rel.name, rel.rls, at.reach,
         EXISTS (SELECT 1 FROM polc WHERE polc.oid = rel.oid) AS has_policy,
         CASE
           WHEN NOT rel.rls AND (at.write_rank IS NOT NULL OR at.read_rank IS NOT NULL) THEN '1 OPEN'
           WHEN at.write_rank <= 5 THEN '2 WRITE'
           WHEN at.read_rank <= 5 THEN '3 READ'
           WHEN at.write_rank = 6 OR at.read_rank = 6 THEN '4 STAFF'
           ELSE '5 CLOSED'
         END AS verdict
  FROM rel
  JOIN acc_text at ON at.oid = rel.oid
  WHERE rel.relkind IN ('r', 'p')
),
views AS (
  SELECT v.name, v.relkind, v.invoker,
         coalesce(string_agg(v.rolname || ': ' || v.cmd_list, ' | ' ORDER BY v.rolname)
                    FILTER (WHERE v.cmd_list IS NOT NULL),
                  'no privilege for anon or authenticated') AS privs,
         bool_or(v.cmd_list IS NOT NULL) AS reachable
  FROM (
    SELECT rel.name, rel.relkind, rel.invoker, p.rolname,
           string_agg(p.cmd, ', ' ORDER BY p.cmd_ord) FILTER (WHERE p.can) AS cmd_list
    FROM rel
    JOIN priv p ON p.oid = rel.oid
    WHERE rel.relkind IN ('v', 'm')
    GROUP BY rel.name, rel.relkind, rel.invoker, p.rolname
  ) v
  GROUP BY v.name, v.relkind, v.invoker
),
funcs AS (
  SELECT pr.proname::text || '(' || pg_get_function_identity_arguments(pr.oid) || ')' AS name,
         pr.prosecdef, pg_get_userbyid(pr.proowner) AS owner,
         (SELECT string_agg(ar.rolname, ', ' ORDER BY ar.rolname)
          FROM api_roles ar
          WHERE has_function_privilege(ar.oid, pr.oid, 'EXECUTE')) AS callers
  FROM pg_proc pr
  JOIN pg_namespace n ON n.oid = pr.pronamespace
  WHERE n.nspname = 'public'
    AND pr.prokind = 'f'
    AND pr.prorettype <> 'pg_catalog.trigger'::regtype
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = pr.oid AND d.deptype = 'e')
)
SELECT verdict, object, kind, detail
FROM (
  SELECT t.verdict, t.name AS object, 'table' AS kind,
         'row level security ' || CASE WHEN t.rls THEN 'on' ELSE 'OFF' END || ' | ' || t.reach AS detail,
         t.name AS sort_name, 0 AS sort_sub
  FROM tables t
  WHERE NOT (t.verdict = '5 CLOSED' AND t.rls AND NOT t.has_policy)

  UNION ALL
  SELECT '5 CLOSED', count(*) || ' tables with row level security on and no policy', 'table',
         string_agg(t.name, ', ' ORDER BY t.name),
         '~', 0
  FROM tables t
  WHERE t.verdict = '5 CLOSED' AND t.rls AND NOT t.has_policy
  HAVING count(*) > 0

  UNION ALL
  SELECT t.verdict, t.name || ' / ' || polc.name, 'policy',
         format('%s FOR %s TO %s USING (%s) WITH CHECK (%s) => %s',
                CASE WHEN polc.permissive THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END,
                polc.cmd,
                CASE WHEN polc.polroles = '{0}'::oid[] THEN 'public'
                     ELSE (SELECT string_agg(r.rolname, ', ' ORDER BY r.rolname)
                           FROM pg_roles r WHERE r.oid = ANY (polc.polroles)) END,
                coalesce(polc.qual, '-'), coalesce(polc.chk, '-'),
                CASE WHEN polc.for_api THEN wn.who ELSE 'not for anon or authenticated' END),
         t.name, 1
  FROM polc
  JOIN tables t ON t.oid = polc.oid
  JOIN who_names wn ON wn.who_rank = polc.who_rank

  UNION ALL
  SELECT CASE
           WHEN NOT v.reachable THEN '5 CLOSED'
           WHEN v.relkind = 'm' OR NOT v.invoker THEN '1 OPEN'
           ELSE '6 FOLLOWS TABLES'
         END,
         v.name, CASE v.relkind WHEN 'm' THEN 'matview' ELSE 'view' END,
         CASE
           WHEN v.relkind = 'm' THEN 'materialized view: row level security does not exist for it'
           WHEN v.invoker THEN 'security_invoker: the rules of its tables apply'
           ELSE 'runs with its owner''s rights: the rules of its tables do NOT apply'
         END || ' | ' || v.privs,
         v.name, 0
  FROM views v

  UNION ALL
  SELECT CASE
           WHEN f.callers IS NULL THEN '5 CLOSED'
           WHEN f.prosecdef THEN '2 RUNS AS OWNER'
           ELSE '6 FOLLOWS TABLES'
         END,
         f.name, 'function',
         CASE WHEN f.prosecdef THEN 'SECURITY DEFINER, owner ' || f.owner ELSE 'runs as its caller' END ||
         ' | callable by: ' || coalesce(f.callers, 'neither anon nor authenticated'),
         f.name, 0
  FROM funcs f
) AS report
ORDER BY verdict, sort_name, sort_sub, object;
