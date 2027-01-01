# Database migrations

**Supported target: a new Neon project used only by this application. Other targets, including self-hosted PostgreSQL, existing projects, and child branches, are not supported by this guide.**

> **Warning:** Switching an existing deployment to a new database loses all existing accounts and data. This project's cutover intentionally starts fresh.

In-place upgrade of an existing database is not supported. Use this guide once the Clerk schema migrations (0000, 0001, and 0002) land; those files are not present on main before then. Apply the reviewed, committed migration files by hand with `psql -f`. The application, installation scripts, CI, and preview builds do not run them. Application code uses Drizzle ORM; do not use ad-hoc SQL to change application tables or data.

## Prerequisites

- Create a new Neon project with PostgreSQL 16 or later, using the default database `neondb` and owner `neondb_owner`. Use this empty database on the project's default branch.
- Run all administrator steps as `neondb_owner`, which has `CREATEROLE` and owns `neondb` and its `public` schema. Use psql 16 or later.

## Select and verify the target

Choose two different lowercase names for the new roles and replace `<migration_role>` and `<app_role>` consistently throughout this guide. Create both roles on the project's default branch; do not reuse existing roles.

Use a fresh shell and do not load `.env`. Pass an explicit connection string to every command below. Set `<direct-host>` to the direct (not pooled) host of the new project's default branch, as shown in the Neon Console. Do not put passwords in command lines; `-W` prompts for the password.

```bash
ADMIN_DB='postgresql://neondb_owner@<direct-host>/neondb?sslmode=verify-full&sslrootcert=system'
MIGRATION_DB='postgresql://<migration_role>@<direct-host>/neondb?sslmode=verify-full&sslrootcert=system'
psql -X -W "${ADMIN_DB:?}" -v ON_ERROR_STOP=1 -c 'SELECT current_database(), current_user;'
```

These settings verify the server certificate and hostname; `sslrootcert=system` uses the operating system's trusted certificates. On Windows, set `sslrootcert` to a CA certificate bundle. Stop if the database or login is wrong. In every interactive psql session, run `SELECT current_database(), current_user;` before any DDL; before running migration files, run the same check with the same connection string.

## Create the roles

```bash
psql -X -W --no-readline "${ADMIN_DB:?}" -v ON_ERROR_STOP=1
```

As `neondb_owner`, verify the database and login, then run these checks. The first query must show the expected database and login; the other two must return no rows:

```sql
SELECT current_database(), current_user;
SELECT rolname FROM pg_roles WHERE rolname IN ('<migration_role>', '<app_role>');
SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r', 'p', 'S', 'v', 'm', 'f');
```

If either role already exists or the database is not empty, stop; do not reuse existing roles. Create both roles with SQL, because roles created by default in the Neon Console, CLI, or API receive `neon_superuser`. The database owner also removes the default `PUBLIC` connection and temporary-table permissions; this new project has no running application that depends on them.

```sql
BEGIN;
CREATE ROLE <migration_role> LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE <app_role> LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE neondb TO <migration_role>, <app_role>;
REVOKE CONNECT, TEMPORARY ON DATABASE neondb FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO <migration_role>;
GRANT USAGE ON SCHEMA public TO <app_role>;
COMMIT;
```

## Set passwords

On Neon, `\password` is not supported because it sends a pre-hashed password. For each new role, before starting the application, use the session of the administrator that created it:

1. Run `\set HISTFILE /dev/null` before entering any password. The command above already uses `--no-readline` and `-X` to disable command history and the psql startup file.
2. Set a temporary password with at least 60 bits of entropy: `ALTER ROLE <role_name> WITH PASSWORD '<temporary_password>';`. Do not use the Neon SQL Editor or save this statement to a file.
3. Reset the password on the same project and branch from the Neon Console (select that project and branch, then role menu, **Reset password**), the API, or the CLI, replacing the placeholders:

```bash
neon roles reset-password <role_name> --project-id <project-id> --branch <branch-id>
```

The CLI and API print the new password, so run them in an interactive terminal that is not recorded, and never in CI or any job whose output is logged. Wait for the reset. Store the `<app_role>` password only in the deployment secret store, as part of `DATABASE_URL`. Keep the `<migration_role>` and `neondb_owner` passwords only in an operator-only secret store that the application cannot read. Neon cannot reset a role through the Console, CLI, or API until it has a first password; use those methods for later changes. Disabling psql history does not affect server logging. Neon's `log_statement` defaults to `none`, but other server logging or auditing can record the password statement, so check these settings first. Neon's statement statistics can also retain the temporary password; a Neon administrator can clear them immediately afterward with `SELECT pg_stat_statements_reset();`.

## Apply the migrations

From a checkout containing the reviewed migration files, run in bash:

```bash
psql -X -W "${MIGRATION_DB:?}" -v ON_ERROR_STOP=1 -c 'SELECT current_database(), current_user;'
```

Confirm that the result is `neondb` and `<migration_role>`, then apply the committed files in order. Each file runs in its own transaction:

```bash
(
  set -e
  for file in migrations/0000_baseline.sql migrations/0001_add_clerk_user_id.sql migrations/0002_add_session_table.sql; do
    psql -X -W "${MIGRATION_DB:?}" -v ON_ERROR_STOP=1 --single-transaction -f "$file"
  done
)
```

`<migration_role>` creates and owns the application tables and sequences. If a file fails, stop. A connection can drop after the server commits a file, so reconnect to the same target, verify it, and check the failed file before rerunning anything:

```sql
SELECT to_regclass('public.users') IS NOT NULL AS applied_0000;
SELECT EXISTS ( SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.users') AND attname = 'clerk_user_id' AND NOT attisdropped
) AS applied_0001;
SELECT to_regclass('public.session') IS NOT NULL AS applied_0002;
```

If the failed file's check returns false, correct the cause and rerun that file, then the remaining files in order. If it returns true, skip that file and continue with the remaining files. If the state is unclear, start over with a new Neon project.

## Grant application access

```bash
psql -X -W "${MIGRATION_DB:?}" -v ON_ERROR_STOP=1
```

Verify the target with `SELECT current_database(), current_user;` before running:

```sql
BEGIN;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.users, public.session, public.ai_follower_collective_members, public.ai_follower_collectives, public.ai_interactions, public.ai_followers,
  public.circle_collectives, public.circle_followers, public.circle_invitations, public.circle_members, public.circles, public.direct_chats,
  public.lab_analysis_results, public.lab_circles, public.lab_content, public.lab_templates, public.labs, public.notifications,
  public.pending_responses, public.posts TO <app_role>;
GRANT USAGE, SELECT ON SEQUENCE
  public.users_id_seq, public.ai_follower_collective_members_id_seq, public.ai_follower_collectives_id_seq, public.ai_interactions_id_seq, public.ai_followers_id_seq, public.circle_collectives_id_seq,
  public.circle_followers_id_seq, public.circle_invitations_id_seq, public.circle_members_id_seq, public.circles_id_seq, public.direct_chats_id_seq, public.lab_analysis_results_id_seq,
  public.lab_circles_id_seq, public.lab_content_id_seq, public.lab_templates_id_seq, public.labs_id_seq, public.notifications_id_seq, public.pending_responses_id_seq,
  public.posts_id_seq TO <app_role>;
COMMIT;
```

## Verify access

In the same verified session, run these queries. The ownership query must show that `<migration_role>` owns 20 tables and 19 sequences. The database query may list only `neondb` and, if present, `postgres`, `template0`, and `template1`. Every other query must return no rows.

```sql
SELECT pg_get_userbyid(c.relowner) AS owner, c.relkind, count(*)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'S')
GROUP BY 1, 2
ORDER BY 1, 2;
SELECT datname FROM pg_database WHERE datallowconn AND has_database_privilege('<app_role>', oid, 'CONNECT')
ORDER BY datname;
-- Unexpected CREATE permissions on schemas.
SELECT n.nspname FROM pg_namespace n WHERE has_schema_privilege('<app_role>', n.oid, 'CREATE')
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
UNION ALL SELECT 'database TEMPORARY'
WHERE has_database_privilege('<app_role>', current_database(), 'TEMPORARY')
UNION ALL SELECT 'database CREATE'
WHERE has_database_privilege('<app_role>', current_database(), 'CREATE')
UNION ALL SELECT 'owned object: ' || n.nspname || '.' || c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relowner = (SELECT oid FROM pg_roles WHERE rolname = '<app_role>')
UNION ALL SELECT 'owned database: ' || datname FROM pg_database
WHERE datdba = (SELECT oid FROM pg_roles WHERE rolname = '<app_role>')
UNION ALL SELECT 'owned schema: ' || nspname FROM pg_namespace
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

Store the application's connection string in the deployment secret store as `DATABASE_URL`, never in the repository:

```text
postgresql://<app_role>:<password>@<neon-host>/neondb?sslmode=verify-full
```

Use the `<app_role>` login and its reset password with either the pooled or direct Neon host of this database. Do not add `sslrootcert=system` to this URL; the application's Node.js drivers interpret it as a file path. Before starting, connect as `<app_role>` with an explicit psql connection string to that host and database and verify `SELECT current_database(), current_user;`. After starting the application, confirm that its database connections use `<app_role>`.

Any later child branch, such as a preview, copies its parent's data as well as its roles and their passwords. Create preview branches only from a development branch that holds no production data, never from the production branch. Before using a child branch, reset the passwords of both application roles and of `neondb_owner` on that branch. Each reset command prints the new password, so run these commands in an interactive terminal that is not recorded, and never in CI or any job whose output is logged. Give that branch's application runtime only the `<app_role>` connection string. Keep the `<migration_role>` and `neondb_owner` passwords in an operator-only secret store that the application cannot read. Store every child-branch credential in entries specific to that branch, separate from the parent branch's entries, and give preview operators access only to the child branch's entries:

```bash
neon roles reset-password <migration_role> --project-id <project-id> --branch <child-branch-id>
neon roles reset-password <app_role> --project-id <project-id> --branch <child-branch-id>
neon roles reset-password neondb_owner --project-id <project-id> --branch <child-branch-id>
```

## Later schema changes

`npm run db:push` is for local development databases only. Do not run it against a shared or deployed database. For those databases, commit a reviewed migration and apply that file in a transaction as `<migration_role>`, after verifying the target as described above. When a migration adds an application table or sequence, grant `<app_role>` access to that object explicitly in the same reviewed migration.

Before changing a live database, take a Neon snapshot or create a backup branch. Schedule a maintenance window for changes that rewrite tables or block reads and writes. Start each reviewed migration with `SET LOCAL lock_timeout = '5s';` and run it with `--single-transaction`; if it times out waiting for a lock, the transaction rolls back and the migration can be retried later; after an interrupted connection, first check whether the migration's changes exist.
