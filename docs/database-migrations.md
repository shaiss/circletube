# Database migrations

This runbook applies once the Clerk schema migrations (0000, 0001, and 0002) land. Until then, those migration files are not present on main.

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

1. Start psql with command history disabled, connected as the role that created `app_role` to the intended Neon project and branch: `psql --no-readline --no-psqlrc`, followed by that branch's connection options. Before entering any password, also run `\set HISTFILE /dev/null` in that session.
2. While `app_role` is not yet used by the application, set a temporary password with `ALTER ROLE app_role WITH PASSWORD '<temporary_password>';`, replacing the placeholder with a generated password of at least 60 bits of entropy. Do not use the Neon SQL Editor, put the password in the psql command line, or save this statement to a file.
3. Reset the password on the same project and branch from the Neon Console (select that project and branch, then role menu, **Reset password**), the API, or the CLI. Replace the placeholders below:

```sh
neon roles reset-password app_role --project-id <project-id> --branch <branch-id>
```

Wait for the reset to finish, and store only the newly generated password in the deployment environment's secret store.

The Neon Console, CLI, and API cannot reset the password of a role that has never had one. For later password changes, use one of those reset methods. Disabling local psql history does not change database server logging. On Neon, `log_statement` defaults to `none`, so normal password statements are not written to the server logs; if server statement logging or auditing is enabled, the statement and its password can be recorded there. Check these settings before setting the temporary password. The temporary password can also remain in Neon's statement statistics; a Neon administrator can clear them with `SELECT pg_stat_statements_reset();`.

## Table ownership

`migration_role` must own every application table and sequence listed below, including `users` and `session`. This is the only supported setup. These are the objects created by migrations 0000 through 0002. Do not add objects belonging to other services. When a later migration adds an application table or sequence, add it to the ownership check, the transfer statement, and the grants. Check ownership before applying migrations to an existing database, and again after all migrations and before running any grants:

```sql
SELECT c.relname, c.relkind, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
    AND (
      (c.relkind IN ('r', 'p') AND c.relname IN (
        'users', 'session', 'ai_follower_collective_members',
        'ai_follower_collectives', 'ai_interactions', 'ai_followers',
        'circle_collectives', 'circle_followers', 'circle_invitations',
        'circle_members', 'circles', 'direct_chats',
        'lab_analysis_results', 'lab_circles', 'lab_content',
        'lab_templates', 'labs', 'notifications',
        'pending_responses', 'posts'
      ))
      OR
      (c.relkind = 'S' AND c.relname IN (
        'users_id_seq', 'ai_follower_collective_members_id_seq', 'ai_follower_collectives_id_seq',
        'ai_interactions_id_seq', 'ai_followers_id_seq', 'circle_collectives_id_seq',
        'circle_followers_id_seq', 'circle_invitations_id_seq', 'circle_members_id_seq',
        'circles_id_seq', 'direct_chats_id_seq', 'lab_analysis_results_id_seq',
        'lab_circles_id_seq', 'lab_content_id_seq', 'lab_templates_id_seq',
        'labs_id_seq', 'notifications_id_seq', 'pending_responses_id_seq',
        'posts_id_seq'
      ))
    )
    AND pg_get_userbyid(c.relowner) <> 'migration_role'
ORDER BY c.relname;
```

If the query returns no rows, continue. Otherwise, an earlier `db:push` or the application's former automatic creation of `session` may have left application objects owned by another role.

Keep the application stopped throughout the transfer. Choose one of the transfer procedures below. Save the following SQL block to a file, make any changes described for that procedure, and run it with `psql -v ON_ERROR_STOP=1 -f <file>`. The block runs in a single transaction: if any transfer fails, psql exits and none of that block's transfers remain. It skips application objects that do not exist yet, such as `session` before `0002`, and objects already owned by the destination role.

```sql
BEGIN;

DO $transfer$
DECLARE
  obj record;
  source_owner name := NULL; -- NULL selects every listed object not owned by the destination.
  destination name := 'migration_role';
BEGIN
  -- Tables first; changing a table's owner also changes its linked serial sequences.
  FOR obj IN
    SELECT c.oid, c.relname, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
    AND (
      (c.relkind IN ('r', 'p') AND c.relname IN (
        'users', 'session', 'ai_follower_collective_members',
        'ai_follower_collectives', 'ai_interactions', 'ai_followers',
        'circle_collectives', 'circle_followers', 'circle_invitations',
        'circle_members', 'circles', 'direct_chats',
        'lab_analysis_results', 'lab_circles', 'lab_content',
        'lab_templates', 'labs', 'notifications',
        'pending_responses', 'posts'
      ))
      OR
      (c.relkind = 'S' AND c.relname IN (
        'users_id_seq', 'ai_follower_collective_members_id_seq', 'ai_follower_collectives_id_seq',
        'ai_interactions_id_seq', 'ai_followers_id_seq', 'circle_collectives_id_seq',
        'circle_followers_id_seq', 'circle_invitations_id_seq', 'circle_members_id_seq',
        'circles_id_seq', 'direct_chats_id_seq', 'lab_analysis_results_id_seq',
        'lab_circles_id_seq', 'lab_content_id_seq', 'lab_templates_id_seq',
        'labs_id_seq', 'notifications_id_seq', 'pending_responses_id_seq',
        'posts_id_seq'
      ))
    )
    ORDER BY (c.relkind = 'S'), c.relname
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = obj.oid
        AND pg_get_userbyid(c.relowner) <> destination
        AND (source_owner IS NULL OR pg_get_userbyid(c.relowner) = source_owner)
    ) THEN
      EXECUTE format('ALTER %s public.%I OWNER TO %I',
        CASE WHEN obj.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,
        obj.relname, destination);
    END IF;
  END LOOP;
END
$transfer$;

COMMIT;
```

### Direct transfer

Run the block unchanged as a database administrator. A superuser can transfer any object. Any other administrator must have the current owner's privileges and must be able to `SET ROLE` to `migration_role`; `migration_role` must also have `CREATE` on schema `public`. On Neon, connect as the default owner role with `neon_superuser` privileges. On PostgreSQL 16 or later, if that administrator lacks these permissions, it can grant itself temporary membership, provided it has the `ADMIN` option on both roles:

```sql
BEGIN;
GRANT previous_app_role TO admin_role WITH SET TRUE, INHERIT TRUE;
GRANT migration_role TO admin_role WITH SET TRUE, INHERIT TRUE;
COMMIT;
```

Replace `previous_app_role` with the owner reported by the query, and `admin_role` with the administrator's role. After the transfer, revoke only the temporary memberships you added:

```sql
REVOKE previous_app_role FROM admin_role;
REVOKE migration_role FROM admin_role;
```

### Neon owners created in the Console, CLI, or API

The default Neon owner generally does not have the `ADMIN` option on roles created separately in the Neon Console, CLI, or API. If one of those roles owns application objects and the direct transfer is not possible, use [Neon's shared group procedure](https://neon.com/docs/manage/databases#transfer-database-table-ownership-between-roles). Each role uses a separate connection, so each step below commits separately. Keep the application stopped until every application object belongs to `migration_role` and the grants are complete. Do not use `REASSIGN OWNED`, which also moves objects outside the application list, including databases.

1. Connect as the database owner and create a temporary group. Add each current owner reported by the ownership query, and add `migration_role`. Replace `previous_app_role` with the current owner:

```sql
BEGIN;
CREATE ROLE application_transfer NOLOGIN;
GRANT USAGE, CREATE ON SCHEMA public TO application_transfer;
GRANT application_transfer TO previous_app_role WITH SET TRUE, INHERIT TRUE;
GRANT application_transfer TO migration_role WITH SET TRUE, INHERIT TRUE;
COMMIT;
```

2. Connect as `previous_app_role`. In a copy of the transfer block, set `source_owner name := 'previous_app_role';`, replacing the name with the connected role, and set `destination name := 'application_transfer';`. Run the block. This moves only that role's application objects to the group in one transaction. Repeat for each other current owner.

3. Connect as `migration_role`. In another copy, set `source_owner name := 'application_transfer';` and leave `destination name := 'migration_role';`. Run the block. This moves all of the group's application objects to `migration_role` in one transaction.

4. Check ownership with the query above. When it returns no rows, connect as the database owner that created the group and remove it:

```sql
BEGIN;
REVOKE ALL ON SCHEMA public FROM application_transfer;
DROP ROLE application_transfer;
COMMIT;
```

If the shared-group transfer stops between connections, leave the application stopped, fix the error, and continue with the remaining steps.

Do not grant `migration_role`, any previous owner, or the transfer group to `app_role`. Repeat the ownership query and continue only when it returns no rows.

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

These grants apply only to the listed application tables and sequences. Run them after any ownership transfer and before restarting the application. When a later migration adds an application table or sequence, add that object to this runbook and grant access to it explicitly before deploying.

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
