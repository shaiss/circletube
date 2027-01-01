# Database migrations

> **Warning:** Switching an existing deployment to a new database loses all existing accounts and data. This project's cutover intentionally starts fresh.

This guide covers only setting up a new, empty database for Circletube. **In-place upgrade of an existing database is not supported; create a new database and follow this guide.** Use it once the Clerk schema migrations (0000, 0001, and 0002) land; those files are not present on main before then.

Apply the reviewed, committed migration files by hand with `psql -f`. The application, installation scripts, CI, and preview builds do not run them. Application code uses Drizzle ORM; do not use ad-hoc SQL to change application tables or data.

## Prerequisites

- A dedicated Neon project or branch, or a dedicated PostgreSQL 16+ server, used only by this application. It must hold no other application's databases. Create a new, empty database there, named `app_database` below; on a new Neon project, its empty default `neondb` can be used instead by substituting that name throughout.
- The application connects to PostgreSQL 16+ through Neon's serverless WebSocket driver. A self-hosted PostgreSQL server also needs a Neon-compatible WebSocket proxy. Both the application and its production session store use `DATABASE_URL`; use TLS for remote connections.
- An administrator with `CREATEROLE` that is the database owner or has `CONNECT` on the database with `GRANT OPTION`, and can grant access to schema `public`. On Neon, use the default owner (`neondb_owner`, which has `CREATEROLE`) and create the database as that owner so it owns the database and can grant these permissions.
- psql 16 or later.

## Select and verify the target

PostgreSQL roles are shared across all databases on a server or Neon branch, and Neon child branches inherit their parent's roles. Create the roles on the branch you will use, or deliberately reuse existing roles there. Choose two different lowercase role names and replace `<migration_role>` and `<app_role>` consistently throughout this guide.

Use a fresh shell and do not load `.env`. Pass an explicit connection string to every command below. Set `<direct-host>` to the intended server or Neon branch (a direct connection, not a pooled one), and check it against the intended project and branch in the Neon Console. Do not put passwords in command lines; `-W` prompts for the password.

```bash
ADMIN_DB='postgresql://<administrator>@<direct-host>/app_database?sslmode=verify-full&sslrootcert=system'
MIGRATION_DB='postgresql://<migration_role>@<direct-host>/app_database?sslmode=verify-full&sslrootcert=system'

psql -X -W "${ADMIN_DB:?}" -v ON_ERROR_STOP=1 -c 'SELECT current_database(), current_user;'
```

Remote connections must verify the server certificate and hostname. On Neon, `sslrootcert=system` uses the operating system's trusted certificates; on Windows, set it to the path of a CA certificate bundle. A self-hosted server can use its own CA bundle. Only for a local server without TLS, omit the query string. Stop if the database or login is wrong. In every interactive psql session, run `SELECT current_database(), current_user;` before any DDL; before running migration files, run the same check with the same connection string.

## Create the roles

```bash
psql -X -W --no-readline "${ADMIN_DB:?}" -v ON_ERROR_STOP=1
```

Verify the database and login, then run these checks. Both must return no rows:

```sql
SELECT current_database(), current_user;

SELECT rolname FROM pg_roles WHERE rolname IN ('<migration_role>', '<app_role>');

SELECT n.nspname, c.relname
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND c.relkind IN ('r', 'p', 'S', 'v', 'm', 'f');
```

If a role already exists, choose another name. Only if you deliberately reuse an existing role, skip its `CREATE ROLE` statement, confirm that it has the same attributes and no other role memberships, and confirm that it owns nothing in this new database. Create both roles with SQL; on Neon, roles created by default in the Console, CLI, or API receive `neon_superuser`.

```sql
BEGIN;
CREATE ROLE <migration_role> LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE <app_role> LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE app_database TO <migration_role>, <app_role>;
REVOKE CONNECT, TEMPORARY ON DATABASE app_database FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO <migration_role>;
GRANT USAGE ON SCHEMA public TO <app_role>;
COMMIT;
```

As the owner of each other database you control on this server or branch, such as an unused `neondb` or `postgres`, also run `REVOKE CONNECT, TEMPORARY ON DATABASE <other_database> FROM PUBLIC;`. Do not revoke access that other administrators or tools on that server need.

## Set passwords

On standard PostgreSQL, use `\password <migration_role>` and `\password <app_role>`.

On Neon, `\password` is not supported because it sends a pre-hashed password. For each new role, before starting the application, use the session of the administrator that created it:

1. Run `\set HISTFILE /dev/null` before entering any password. The command above already uses `--no-readline` and `-X` to disable command history and the psql startup file.
2. Set a temporary password with at least 60 bits of entropy: `ALTER ROLE <role_name> WITH PASSWORD '<temporary_password>';`. Do not use the Neon SQL Editor or save this statement to a file.
3. Reset the password on the same project and branch from the Neon Console (select that project and branch, then role menu, **Reset password**), the API, or the CLI, replacing the placeholders:

```bash
neon roles reset-password <role_name> --project-id <project-id> --branch <branch-id>
```

Wait for the reset and store only the new password in the appropriate secret store. Neon cannot reset a role through the Console, CLI, or API until it has a first password; use those methods for later changes. Disabling psql history does not affect server logging. Neon's `log_statement` defaults to `none`, but other server logging or auditing can record the password statement, so check these settings first. Neon's statement statistics can also retain the temporary password; a Neon administrator can clear them immediately afterward with `SELECT pg_stat_statements_reset();`.

## Apply the migrations

From a checkout containing the reviewed migration files, run in bash:

```bash
psql -X -W "${MIGRATION_DB:?}" -v ON_ERROR_STOP=1 -c 'SELECT current_database(), current_user;'
```

Confirm that the result is `app_database` and `<migration_role>`, then apply the committed files in order. Each file runs in its own transaction:

```bash
(
  set -e
  for file in migrations/0000_baseline.sql migrations/0001_add_clerk_user_id.sql migrations/0002_add_session_table.sql; do
    psql -X -W "${MIGRATION_DB:?}" -v ON_ERROR_STOP=1 --single-transaction -f "$file"
  done
)
```

`<migration_role>` creates and owns the application tables and sequences. If a file fails, stop; that file is rolled back. Correct the cause, then rerun that file and the remaining files in order.

## Grant application access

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
TO <app_role>;
GRANT USAGE, SELECT ON SEQUENCE
  public.users_id_seq, public.ai_follower_collective_members_id_seq, public.ai_follower_collectives_id_seq,
  public.ai_interactions_id_seq, public.ai_followers_id_seq, public.circle_collectives_id_seq,
  public.circle_followers_id_seq, public.circle_invitations_id_seq, public.circle_members_id_seq,
  public.circles_id_seq, public.direct_chats_id_seq, public.lab_analysis_results_id_seq,
  public.lab_circles_id_seq, public.lab_content_id_seq, public.lab_templates_id_seq,
  public.labs_id_seq, public.notifications_id_seq, public.pending_responses_id_seq,
  public.posts_id_seq
TO <app_role>;
COMMIT;
```

## Verify access

In the same verified session, run these queries. The ownership query must show that `<migration_role>` owns 20 tables and 19 sequences. The database query may list only `app_database` and, if present, `postgres`, `template0`, and `template1`. Every other query must return no rows.

```sql
SELECT pg_get_userbyid(c.relowner) AS owner, c.relkind, count(*)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'S')
GROUP BY 1, 2
ORDER BY 1, 2;

SELECT datname FROM pg_database
WHERE datallowconn AND has_database_privilege('<app_role>', oid, 'CONNECT')
ORDER BY datname;

-- Unexpected CREATE permissions on schemas.
SELECT n.nspname FROM pg_namespace n
WHERE has_schema_privilege('<app_role>', n.oid, 'CREATE')
   OR EXISTS (SELECT 1 FROM aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
              WHERE a.grantee = 0 AND a.privilege_type = 'CREATE')
ORDER BY n.nspname;

-- Non-application tables, views, and sequences accessible to <app_role> or PUBLIC.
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
        has_sequence_privilege('<app_role>', c.oid, 'USAGE, SELECT, UPDATE')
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
        has_table_privilege('<app_role>', c.oid,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        OR has_any_column_privilege('<app_role>', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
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

-- Unexpected application-role attributes, memberships, database access, or ownership.
SELECT 'role attributes' AS problem
FROM pg_roles WHERE rolname = '<app_role>'
  AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
UNION ALL SELECT 'role membership: ' || r.rolname
FROM pg_roles r
WHERE r.rolname <> '<app_role>'
  AND pg_has_role('<app_role>', r.oid, 'MEMBER')
UNION ALL SELECT 'database CREATE'
WHERE has_database_privilege('<app_role>', current_database(), 'CREATE')
UNION ALL SELECT 'owned object: ' || n.nspname || '.' || c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relowner = (SELECT oid FROM pg_roles WHERE rolname = '<app_role>')
UNION ALL SELECT 'owned database: ' || datname
FROM pg_database
WHERE datdba = (SELECT oid FROM pg_roles WHERE rolname = '<app_role>')
UNION ALL SELECT 'owned schema: ' || nspname
FROM pg_namespace
WHERE nspowner = (SELECT oid FROM pg_roles WHERE rolname = '<app_role>');

-- Application objects missing the required application permissions.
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
    ) THEN NOT has_sequence_privilege('<app_role>', c.oid, 'USAGE')
    WHEN c.relkind = 'r' AND c.relname IN (
      'users', 'session', 'ai_follower_collective_members', 'ai_follower_collectives',
      'ai_interactions', 'ai_followers', 'circle_collectives', 'circle_followers',
      'circle_invitations', 'circle_members', 'circles', 'direct_chats',
      'lab_analysis_results', 'lab_circles', 'lab_content', 'lab_templates',
      'labs', 'notifications', 'pending_responses', 'posts'
    ) THEN NOT (
      has_table_privilege('<app_role>', c.oid, 'SELECT')
      AND has_table_privilege('<app_role>', c.oid, 'INSERT')
      AND has_table_privilege('<app_role>', c.oid, 'UPDATE')
      AND has_table_privilege('<app_role>', c.oid, 'DELETE')
    )
    ELSE false
  END
ORDER BY n.nspname, c.relname;
```

The object check excludes PostgreSQL's built-in system catalogs. If any unexpected result appears, stop and correct the permissions as the owner or an administrator before starting the application.

## Start the application

Connect as `<app_role>` with an explicit connection string and run `SELECT current_database(), current_user;` to confirm the target. Store the application's connection string for this database as `<app_role>` in the deployment secret store as `DATABASE_URL`, never in the repository. For the application, use `sslmode=verify-full` without `sslrootcert=system`: its Node.js drivers verify certificates using Node's trusted certificates, and treat `sslrootcert` as a file path. After starting the application, confirm that its database connections use `<app_role>`.

## Later schema changes

`npm run db:push` is for local development databases only. Do not run it against a shared or deployed database. For those databases, commit a reviewed migration and apply that file in a transaction as `<migration_role>`, after verifying the target as described above. When a migration adds an application table or sequence, grant `<app_role>` access to that object explicitly in the same reviewed migration.

Before changing a live database, take a Neon snapshot or create a backup branch (or a backup on self-hosted PostgreSQL). Schedule a maintenance window for changes that rewrite tables or block reads and writes. Start each reviewed migration with `SET LOCAL lock_timeout = '5s';` and run it with `--single-transaction`; if it times out waiting for a lock, the transaction rolls back and the migration can be retried later.
