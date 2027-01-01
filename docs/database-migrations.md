# Database migrations

The database owner applies migrations by hand. The application, installation scripts, CI, and preview builds do not run them.

Use `psql -v ON_ERROR_STOP=1 --single-transaction -f <file>` with the owner's connection for each file. Stop the application, or otherwise prevent writes, while changing an existing database, and take a backup first.

## New database

Apply these files in order:

1. `migrations/0000_baseline.sql`
2. `migrations/0001_add_clerk_user_id.sql`
3. `migrations/0002_add_session_table.sql`

Then grant the application role access as described below.

## Existing database

- **Never run `0000_baseline.sql` or `drizzle-kit migrate` (`drizzle migrate`) against an existing database.** Drizzle has no record of migrations that were applied by hand or of a schema created with `db:push`, so it would try to create the existing schema again.
- Skip `0000_baseline.sql`. Apply only `0001_add_clerk_user_id.sql`, then `0002_add_session_table.sql` if needed.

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

Rename individual accounts to unused names, changing only `users.username`. Use 3 to 20 characters from `a-z`, `0-9`, and `_`, and avoid reserved names. Keep each account's `id`; related rows refer to that id and remain attached.

```sql
BEGIN;
UPDATE users
SET username = 'new_unique_username'
WHERE id = 123;
COMMIT;
```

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

Also replace `app_database`. The application role does not need `CREATE` on the database or schema, and does not need to own any tables.

To cover tables and sequences created later by the same owner:

```sql
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_role;
```

Without default privileges, repeat the table and sequence grants after migrations that add tables or sequences.
