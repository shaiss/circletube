# Database migrations

The database owner applies migrations by hand. The application, installation scripts, CI, and preview builds do not run them.

Use `psql -v ON_ERROR_STOP=1 --single-transaction -f <file>` with a connection for the role that owns the tables, or a suitably privileged migration role, for each file. Stop the application, or otherwise prevent writes, while changing an existing database, and take a backup first.

## New database

Apply these files in order:

1. `migrations/0000_baseline.sql`
2. `migrations/0001_add_clerk_user_id.sql`
3. `migrations/0002_add_session_table.sql`

Create these objects with a separate owner or migration role, then grant the application role access as described below. The application role must end up with read and write access only, without owning any tables or sequences.

## Existing database

- **Never run `0000_baseline.sql` or `drizzle-kit migrate` (`drizzle migrate`) against an existing database.** Drizzle has no record of migrations that were applied by hand or of a schema created with `db:push`, so it would try to create the existing schema again.
- Skip `0000_baseline.sql`. Apply only `0001_add_clerk_user_id.sql`, then `0002_add_session_table.sql` if needed.

Run existing-schema migrations as the role that owns the existing tables, or as a suitably privileged migration role (a role with the owner's privileges, or a superuser). `ALTER TABLE` in 0001 requires this. If an earlier `db:push` ran as the application role, that role owns the tables it created.

Check table ownership before applying migrations:

```sql
SELECT tablename, tableowner
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
```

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

Apply `0002_add_session_table.sql` before starting the application in production. The application no longer creates the `session` table itself.

Check whether the table already exists:

```sql
SELECT to_regclass('public.session');
```

If it exists, **skip `0002`**, because running it fails when the `session` table is already present. Confirm that the existing table has `sid varchar NOT NULL` as its primary key, `sess json NOT NULL`, `expire timestamp(6) NOT NULL`, and an index on `expire`.

## Application role permissions

As the database owner, replace `app_role` with the application role name and run:

```sql
GRANT CONNECT ON DATABASE app_database TO app_role;
GRANT USAGE ON SCHEMA public TO app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_role;
```

Also replace `app_database`. On a fresh install, the application role must have only read and write access and must not own any tables or sequences. Do not grant it `CREATE` on the database or schema. If ownership checks on an existing database show that the application role owns tables, have the owner plan a transfer of that ownership to a dedicated migration role.

To cover tables and sequences created later by the same owner:

```sql
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_role;
```

Without default privileges, repeat the table and sequence grants after migrations that add tables or sequences.
