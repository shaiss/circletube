# Database migrations

Apply migrations by hand. The application, installation scripts, CI, and preview builds do not run them.

Use `psql -v ON_ERROR_STOP=1 --single-transaction -f <file>` for each file. Plan a maintenance window and stop the application before changing an existing database, and take a backup first. `0001` takes an `ACCESS EXCLUSIVE` lock on `users`, which blocks both reads and writes, so sign-in and other queries that read users wait until it finishes.

## Roles

- **Migration role** (`migration_role`): owns the application tables and sequences and has `CREATE` on schema `public`. Normally one role has both.
  - `0001` changes the existing `users` table, so `migration_role` must own that table before running it.
  - `0000` and `0002` create tables, so they must run as a role with `CREATE` on schema `public`. Use the same migration role for all files so that it owns every table.
- **Application login** (`app_role`): a separate role that can only read and write application data. It does not own tables or sequences and cannot create objects.

Create the application login with SQL as a role administrator, without granting it any other roles:

```sql
CREATE ROLE app_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
```

On standard PostgreSQL, set its password separately using psql's `\password app_role` command.

On Neon, roles created in the Console or through the API receive `neon_superuser`, so create `app_role` with SQL. Neon does not support `\password`, which sends a pre-hashed password. Instead:

1. While `app_role` is not yet used by the application, set a temporary password from psql, connected as the role that created `app_role`, with `ALTER ROLE app_role WITH PASSWORD '<temporary_password>';`, replacing the placeholder with a generated password of at least 60 bits of entropy. Do not use the Neon SQL Editor or save this statement to a file.
2. Reset the password from the Neon Console (role menu, **Reset password**), the API, or `neon roles reset-password app_role`. Wait for the reset to finish, and store only the newly generated password in the deployment environment's secret store.

The Neon Console, CLI, and API cannot reset the password of a role that has never had one. For later password changes, use one of those reset methods. The temporary password can remain in Neon's statement statistics; a Neon administrator can clear them with `SELECT pg_stat_statements_reset();`.

## Table ownership

`migration_role` must own every application table and sequence in schema `public`, including `session`. This is the only supported setup. Check ownership before applying migrations to an existing database, and again after all migrations and before running any grants:

```sql
SELECT c.relname, c.relkind, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'S', 'v', 'm')
  AND pg_get_userbyid(c.relowner) <> 'migration_role'
ORDER BY c.relname;
```

If the query returns no rows, continue. Otherwise, an earlier `db:push` or the application's former automatic creation of `session` may have left objects owned by another role. Transfer each listed object before continuing:

```sql
ALTER TABLE public.users OWNER TO migration_role;
ALTER TABLE public.session OWNER TO migration_role;
-- For a remaining sequence: ALTER SEQUENCE public.<sequence_name> OWNER TO migration_role;
```

Run transfers as a database administrator. A superuser can transfer any object. Any other administrator must have the current owner's privileges and must be able to `SET ROLE` to `migration_role`; `migration_role` must also have `CREATE` on schema `public`. On Neon, connect as the default owner role with `neon_superuser` privileges. On PostgreSQL 16 or later, if that administrator lacks these permissions, it can grant itself temporary membership, provided it has the `ADMIN` option on both roles:

```sql
GRANT previous_app_role TO admin_role WITH SET TRUE, INHERIT TRUE;
GRANT migration_role TO admin_role WITH SET TRUE, INHERIT TRUE;
```

Replace `previous_app_role` with the owner reported by the query, and `admin_role` with the administrator's role. After the transfer, revoke only the temporary memberships you added:

```sql
REVOKE previous_app_role FROM admin_role;
REVOKE migration_role FROM admin_role;
```

Do not grant either role to `app_role`. Changing the owner of a table also changes the owner of serial sequences linked to its columns. Repeat the ownership query and continue only when it returns no rows.

## New database

As `migration_role`, apply these files in order:

1. `migrations/0000_baseline.sql`
2. `migrations/0001_add_clerk_user_id.sql`
3. `migrations/0002_add_session_table.sql`

Then grant and verify the application login's access, and configure the application connection as described below before starting the application.

## Existing database

- **Never run `0000_baseline.sql` or `drizzle-kit migrate` (`drizzle migrate`) against an existing database.** Drizzle has no record of migrations that were applied by hand or of a schema created with `db:push`, so it would try to create the existing schema again.
- Skip `0000_baseline.sql`. Apply only `0001_add_clerk_user_id.sql`, then `0002_add_session_table.sql` if needed.

Complete the ownership check and any transfers described in [Table ownership](#table-ownership), then run the migrations as `migration_role`. After transferring ownership, `migration_role` must run the grants below before the application restarts.

`0001` is a single atomic block. It first checks for usernames that are equal when case is ignored. If it finds any, it stops before changing the schema and reports only the number of affected groups. It never merges or deletes accounts. If a previous run of an earlier version applied only part of `0001`, run the current file again; steps that already completed are left in place.

## Resolving duplicate usernames

Find the affected accounts:

```sql
SELECT u.id, u.username
FROM users u
JOIN (
  SELECT lower(username) AS folded
  FROM users
  GROUP BY lower(username)
  HAVING count(*) > 1
) d ON lower(u.username) = d.folded
ORDER BY lower(u.username), u.id;
```

Renaming an account changes the name used to sign in. Sign-in matches usernames exactly, including case, and there is no self-service recovery for a changed name. Before applying any rename, coordinate with each affected user, agree on the new name, and record the old-to-new mapping together with the account id. Store this record privately and do not commit it.

Apply the agreed renames with a reviewed script or migration that uses Drizzle ORM, run by the table-owning role or migration role, rather than ad hoc SQL. Change only `users.username` to an unused name of 3 to 20 characters from `a-z`, `0-9`, and `_`, avoiding reserved names. Keep each account's `id`; foreign keys refer to that id, so related rows remain attached. Never merge or delete accounts.

Run the search again to confirm that no duplicates remain, then retry `0001`.

## Session table

Apply `0002_add_session_table.sql` as the migration role before starting the application in production. This role needs `CREATE` on schema `public` to create the table. The application no longer creates the `session` table itself.

Check whether the table already exists:

```sql
SELECT to_regclass('public.session');
```

If it exists, **skip `0002`**, because running it fails when the `session` table is already present. The previous application login may have created this table; it must be owned by `migration_role` as described in [Table ownership](#table-ownership). Confirm that the existing table has `sid varchar NOT NULL` as its primary key, `sess json NOT NULL`, `expire timestamp(6) NOT NULL`, and an index on `expire`.

## Application role permissions

After completing all migrations, repeat the ownership query from [Table ownership](#table-ownership). Only when it returns no rows, run the following as `migration_role`. Replace the placeholder names with the actual role and database names.

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_role;

ALTER DEFAULT PRIVILEGES FOR ROLE migration_role IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_role;
ALTER DEFAULT PRIVILEGES FOR ROLE migration_role IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_role;
```

The default privileges cover tables and sequences that `migration_role` creates later. Run these grants after any ownership transfer and before restarting the application.

Only the owner of a database can grant access to that database, and only the owner of a schema can grant access to that schema. As `migration_role`, or as the respective owner if different, also run:

```sql
GRANT CONNECT ON DATABASE app_database TO app_role;
GRANT USAGE ON SCHEMA public TO app_role;
```

## Verifying the application login

Not granting `CREATE` directly does not guarantee that the application login has only read and write access. It can also receive privileges through `PUBLIC` or membership in other roles.

On PostgreSQL 14 and earlier, `PUBLIC` has `CREATE` on schema `public` by default. PostgreSQL 15 and later do not grant this by default, but databases upgraded from earlier versions can retain the old permission. Check:

```sql
SELECT has_schema_privilege('app_role','public','CREATE');
```

If this returns true, confirm that no other role or process depends on the shared permission. Make sure the migration role will still have `CREATE`, then have the owner of schema `public` run:

```sql
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
```

If the check is still true afterwards, look for a direct grant to `app_role` or a grant through another role.

Before deploying, run the following queries:

```sql
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls
FROM pg_roles
WHERE rolname = 'app_role';

SELECT
  has_database_privilege('app_role', 'app_database', 'CREATE') AS can_create_in_database,
  has_schema_privilege('app_role', 'public', 'CREATE') AS can_create_in_public;

SELECT r.rolname AS member_of
FROM pg_roles r
WHERE r.rolname <> 'app_role'
  AND pg_has_role('app_role', r.oid, 'MEMBER')
ORDER BY r.rolname;

SELECT n.nspname, c.relname, c.relkind
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'S', 'v', 'm')
  AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = 'app_role')
ORDER BY c.relname;
```

Every flag in the first query must be false, and both privileges in the second query must be false. The role-membership query should return no rows; in particular, the application login must not be a member of `migration_role`, a superuser, or any provider-defined administrative role. The last query should also return no rows, because the application login must not own application objects. Resolve any unexpected result and repeat these checks before starting the application.

Confirm that the application login can read and write the tables:

```sql
SELECT
  has_table_privilege('app_role', 'public.users', 'SELECT') AS can_select,
  has_table_privilege('app_role', 'public.users', 'INSERT') AS can_insert,
  has_table_privilege('app_role', 'public.users', 'UPDATE') AS can_update,
  has_table_privilege('app_role', 'public.users', 'DELETE') AS can_delete,
  has_sequence_privilege('app_role', 'public.users_id_seq', 'USAGE') AS can_use_sequence;
```

Confirm the same permissions on the session table. All four results must be true:

```sql
SELECT
  has_table_privilege('app_role', 'public.session', 'SELECT') AS can_select,
  has_table_privilege('app_role', 'public.session', 'INSERT') AS can_insert,
  has_table_privilege('app_role', 'public.session', 'UPDATE') AS can_update,
  has_table_privilege('app_role', 'public.session', 'DELETE') AS can_delete;
```

## Configuring the application connection

Before starting or restarting the application, update `DATABASE_URL` in the deployment so that it connects as `app_role`. Both the database pool and the production session store read `DATABASE_URL`. Store this connection value in the deployment environment's secret store, never in the repository. Use `migration_role` only for manual migrations.

After restarting and opening a page or signing in, confirm that the application is connected as `app_role` and that the previous login has no remaining application connections:

```sql
SELECT usename, count(*) AS connections
FROM pg_stat_activity
WHERE datname = current_database()
  AND usename IN ('app_role', 'previous_app_role')
GROUP BY usename
ORDER BY usename;
```

Running `SELECT current_user;` through the application's own database connection must also return `app_role`. Connecting separately with `app_role` only checks that this login works; it does not show which login the application uses.

Once the application works as `app_role`, confirm that no other service, job, or operator uses the previous login (`previous_app_role`). Then remove that login's access to this database or disable it. To disable it, run the following as a role administrator:

```sql
ALTER ROLE previous_app_role NOLOGIN;
```

Disabling login does not close existing connections; end any remaining ones after confirming they are no longer needed. If `previous_app_role` is also `migration_role` or is still needed elsewhere, do not disable it; remove it from the application's configuration instead, and make sure the application now uses `app_role`. Remove `DATABASE_URL` values for the previous login from the deployment environment.
