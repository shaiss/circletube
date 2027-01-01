# Database migrations

This guide covers only setting up a new, empty database for Circletube. **In-place upgrade of an existing database is not supported; create a new database and follow this guide.**

This guide applies once the Clerk schema migrations (0000, 0001, and 0002) land. Until then, those migration files are not present on main.

Apply the reviewed, committed migration files by hand with `psql -f`. The application, installation scripts, CI, and preview builds do not run them. Application code reads and writes data through Drizzle ORM; do not use ad-hoc SQL to change application tables or data.

## Prerequisites

- PostgreSQL 16 or later.
- A new, empty database dedicated to this application, named `app_database` below. On Neon, create it on the intended project and branch and use a direct connection, not a pooled one.
- An administrator login for that database that can create roles and grant access to schema `public`. On Neon, use the database owner, such as `neondb_owner`.

## Select and verify the target

Use a fresh shell and do not load `.env`. Every command below passes an explicit connection string for the intended host and database. Replace the placeholders, using the host of the intended PostgreSQL server or Neon branch for `<direct-host>`. Check the host and database against the intended project and branch in the Neon Console before connecting. Do not put passwords in these command-line connection strings; `-W` prompts for the password.

```bash
ADMIN_DB='postgresql://<administrator>@<direct-host>/app_database?sslmode=require'
MIGRATION_DB='postgresql://migration_role@<direct-host>/app_database?sslmode=require'

psql -X -W "${ADMIN_DB:?}" -v ON_ERROR_STOP=1 -c 'SELECT current_database(), current_user;'
```

For a local server without TLS, omit `?sslmode=require`. The result must show the intended database and login. In every interactive psql session, run `SELECT current_database(), current_user;` before any DDL. Before running migration files, run the same check with the same connection string. Stop if the database or login is not the intended one.

## Create the roles

Connect as the administrator:

```bash
psql -X -W --no-readline "${ADMIN_DB:?}" -v ON_ERROR_STOP=1
```

Verify the database and login, then confirm that the database is empty:

```sql
SELECT current_database(), current_user;

SELECT n.nspname, c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND c.relkind IN ('r', 'p', 'S', 'v', 'm', 'f');
```

The second query must return no rows. Create both roles with SQL, without granting either role membership in another role. On Neon, roles created in the Console or API, or by the CLI without an access option, receive `neon_superuser`.

```sql
BEGIN;
CREATE ROLE migration_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE app_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE app_database TO migration_role, app_role;
GRANT USAGE, CREATE ON SCHEMA public TO migration_role;
GRANT USAGE ON SCHEMA public TO app_role;
COMMIT;
```

## Set passwords

On standard PostgreSQL, use `\password migration_role` and `\password app_role`.

On Neon, `\password` is not supported because it sends a pre-hashed password. Perform these steps separately for `migration_role` and `app_role`, in the session connected as the administrator that created them, before starting the application:

1. Before entering any password, run `\set HISTFILE /dev/null`. The connection command above already uses `--no-readline` and `-X`, which disable command history and the psql startup file.
2. Set a temporary password with `ALTER ROLE <role_name> WITH PASSWORD '<temporary_password>';`. Use a generated password with at least 60 bits of entropy. Do not use the Neon SQL Editor, put the password in the psql command line, or save this statement to a file.
3. Reset the password on the same project and branch from the Neon Console (select that project and branch, then role menu, **Reset password**), the API, or the CLI. Replace the placeholders in the following command:

```bash
neon roles reset-password <role_name> --project-id <project-id> --branch <branch-id>
```

Wait for the reset to finish and store only the newly generated password in the appropriate secret store. The Neon Console, CLI, and API cannot reset a role that has never had a password. For later password changes, use one of those reset methods.

Disabling local psql history does not change database server logging. On Neon, `log_statement` defaults to `none`, so normal password statements are not written to server logs. If server statement logging or auditing is enabled, the statement and its password can be recorded there; check these settings first. The temporary password can also remain in Neon's statement statistics. A Neon administrator can clear them with `SELECT pg_stat_statements_reset();` immediately after setting the temporary password.

## Apply the migrations

Use a checkout containing the reviewed migration files. In bash, run:

```bash
psql -X -W "${MIGRATION_DB:?}" -v ON_ERROR_STOP=1 -c 'SELECT current_database(), current_user;'
```

Confirm that the result is `app_database` and `migration_role`, then apply the committed files in order. Each file runs in its own transaction, and the sequence stops if a file fails:

```bash
(
  set -e
  for file in \
    migrations/0000_baseline.sql \
    migrations/0001_add_clerk_user_id.sql \
    migrations/0002_add_session_table.sql
  do
    psql -X -W "${MIGRATION_DB:?}" -v ON_ERROR_STOP=1 --single-transaction -f "$file"
  done
)
```

`migration_role` creates and owns the application tables and sequences. If a migration fails, stop and do not apply later files or start the application. The failed file is rolled back. After correcting the cause, rerun that file and the remaining files in order.

## Grant application access

Connect as `migration_role`:

```bash
psql -X -W "${MIGRATION_DB:?}" -v ON_ERROR_STOP=1
```

Verify the target with `SELECT current_database(), current_user;` before running:

```sql
BEGIN;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.users, public.session, public.ai_follower_collective_members,
  public.ai_follower_collectives, public.ai_interactions, public.ai_followers,
  public.circle_collectives, public.circle_followers, public.circle_invitations,
  public.circle_members, public.circles, public.direct_chats,
  public.lab_analysis_results, public.lab_circles, public.lab_content,
  public.lab_templates, public.labs, public.notifications,
  public.pending_responses, public.posts
TO app_role;

GRANT USAGE, SELECT ON SEQUENCE
  public.users_id_seq, public.ai_follower_collective_members_id_seq, public.ai_follower_collectives_id_seq,
  public.ai_interactions_id_seq, public.ai_followers_id_seq, public.circle_collectives_id_seq,
  public.circle_followers_id_seq, public.circle_invitations_id_seq, public.circle_members_id_seq,
  public.circles_id_seq, public.direct_chats_id_seq, public.lab_analysis_results_id_seq,
  public.lab_circles_id_seq, public.lab_content_id_seq, public.lab_templates_id_seq,
  public.labs_id_seq, public.notifications_id_seq, public.pending_responses_id_seq,
  public.posts_id_seq
TO app_role;

COMMIT;
```

## Verify access

In the same verified session, run these queries. The first must show that `migration_role` owns 20 tables and 19 sequences; the next three must return no rows.

```sql
SELECT pg_get_userbyid(c.relowner) AS owner, c.relkind, count(*)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'S')
GROUP BY 1, 2
ORDER BY 1, 2;
```

```sql
-- Schemas where app_role or PUBLIC can create objects.
SELECT n.nspname
FROM pg_namespace n
WHERE has_schema_privilege('app_role', n.oid, 'CREATE')
   OR EXISTS (
     SELECT 1
     FROM aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
     WHERE a.grantee = 0 AND a.privilege_type = 'CREATE'
   )
ORDER BY n.nspname;
```

```sql
-- Non-application tables, views, and sequences accessible to app_role or PUBLIC.
SELECT n.nspname, c.relname, c.relkind
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND CASE
    WHEN c.relkind = 'S' THEN
      NOT (n.nspname = 'public' AND c.relname IN (
      'users_id_seq', 'ai_follower_collective_members_id_seq', 'ai_follower_collectives_id_seq', 'ai_interactions_id_seq',
      'ai_followers_id_seq', 'circle_collectives_id_seq', 'circle_followers_id_seq', 'circle_invitations_id_seq',
      'circle_members_id_seq', 'circles_id_seq', 'direct_chats_id_seq', 'lab_analysis_results_id_seq',
      'lab_circles_id_seq', 'lab_content_id_seq', 'lab_templates_id_seq', 'labs_id_seq',
      'notifications_id_seq', 'pending_responses_id_seq', 'posts_id_seq'
      ))
      AND (
        has_sequence_privilege('app_role', c.oid, 'USAGE, SELECT, UPDATE')
        OR EXISTS (SELECT 1 FROM aclexplode(c.relacl) a WHERE a.grantee = 0)
      )
    WHEN c.relkind IN ('r', 'p', 'v', 'm', 'f') THEN
      NOT (n.nspname = 'public' AND c.relname IN (
      'users', 'session', 'ai_follower_collective_members', 'ai_follower_collectives',
      'ai_interactions', 'ai_followers', 'circle_collectives', 'circle_followers',
      'circle_invitations', 'circle_members', 'circles', 'direct_chats',
      'lab_analysis_results', 'lab_circles', 'lab_content', 'lab_templates',
      'labs', 'notifications', 'pending_responses', 'posts'
      ))
      AND (
        has_table_privilege('app_role', c.oid,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        OR has_any_column_privilege('app_role', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
        OR EXISTS (SELECT 1 FROM aclexplode(c.relacl) a WHERE a.grantee = 0)
        OR EXISTS (
          SELECT 1 FROM pg_attribute col
          CROSS JOIN LATERAL aclexplode(col.attacl) a
          WHERE col.attrelid = c.oid AND a.grantee = 0
        )
      )
    ELSE false
  END
ORDER BY n.nspname, c.relname;
```

```sql
-- Unexpected application-role attributes, memberships, database access, or ownership.
SELECT 'role attributes' AS problem
FROM pg_roles
WHERE rolname = 'app_role'
  AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
UNION ALL
SELECT 'role membership: ' || r.rolname
FROM pg_roles r
WHERE r.rolname <> 'app_role'
  AND pg_has_role('app_role', r.oid, 'MEMBER')
UNION ALL
SELECT 'database CREATE'
WHERE has_database_privilege('app_role', current_database(), 'CREATE')
UNION ALL
SELECT 'owned object: ' || n.nspname || '.' || c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relowner = (SELECT oid FROM pg_roles WHERE rolname = 'app_role')
UNION ALL
SELECT 'owned database: ' || datname
FROM pg_database
WHERE datdba = (SELECT oid FROM pg_roles WHERE rolname = 'app_role')
UNION ALL
SELECT 'owned schema: ' || nspname
FROM pg_namespace
WHERE nspowner = (SELECT oid FROM pg_roles WHERE rolname = 'app_role');
```

The object check excludes PostgreSQL's built-in system catalogs. If any unexpected result appears, stop and correct the permissions before starting the application. Only the owner of a schema or object, or an administrator with its privileges, can revoke those permissions.

Confirm that `app_role` can read and write every listed application table and use every listed sequence:

```sql
SELECT n.nspname, c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND CASE
    WHEN c.relkind = 'S' AND c.relname IN (
      'users_id_seq', 'ai_follower_collective_members_id_seq', 'ai_follower_collectives_id_seq', 'ai_interactions_id_seq',
      'ai_followers_id_seq', 'circle_collectives_id_seq', 'circle_followers_id_seq', 'circle_invitations_id_seq',
      'circle_members_id_seq', 'circles_id_seq', 'direct_chats_id_seq', 'lab_analysis_results_id_seq',
      'lab_circles_id_seq', 'lab_content_id_seq', 'lab_templates_id_seq', 'labs_id_seq',
      'notifications_id_seq', 'pending_responses_id_seq', 'posts_id_seq'
    ) THEN NOT has_sequence_privilege('app_role', c.oid, 'USAGE')
    WHEN c.relkind = 'r' AND c.relname IN (
      'users', 'session', 'ai_follower_collective_members', 'ai_follower_collectives',
      'ai_interactions', 'ai_followers', 'circle_collectives', 'circle_followers',
      'circle_invitations', 'circle_members', 'circles', 'direct_chats',
      'lab_analysis_results', 'lab_circles', 'lab_content', 'lab_templates',
      'labs', 'notifications', 'pending_responses', 'posts'
    ) THEN NOT (
      has_table_privilege('app_role', c.oid, 'SELECT')
      AND has_table_privilege('app_role', c.oid, 'INSERT')
      AND has_table_privilege('app_role', c.oid, 'UPDATE')
      AND has_table_privilege('app_role', c.oid, 'DELETE')
    )
    ELSE false
  END
ORDER BY n.nspname, c.relname;
```

This query must also return no rows.

## Start the application

Set the deployment's `DATABASE_URL` in its secret store to the connection string for this database as `app_role`, never in the repository. Connect as `app_role` with its explicit connection string and run `SELECT current_database(), current_user;` to confirm the target. After starting the application, confirm that its database connections use `app_role`.

## Later schema changes

`npm run db:push` is for local development databases only. Do not run it against a shared or deployed database. For those databases, commit a reviewed migration and apply that file in a transaction as `migration_role`, after verifying the target as described above. When a migration adds an application table or sequence, grant `app_role` access to that object explicitly in the same reviewed migration.
