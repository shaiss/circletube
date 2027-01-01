-- Owner-run migration. This single block runs atomically and can be retried.
DO $migration$
DECLARE
  duplicate_groups bigint;
BEGIN
  LOCK TABLE "users" IN ACCESS EXCLUSIVE MODE;

  SELECT count(*) INTO duplicate_groups
  FROM (
    SELECT 1
    FROM "users"
    GROUP BY lower("username")
    HAVING count(*) > 1
  ) AS duplicates;

  IF duplicate_groups > 0 THEN
    RAISE EXCEPTION 'Migration 0001 stopped before changing the schema: % group(s) of usernames differ only by case. Resolve the duplicate usernames manually, then retry.', duplicate_groups;
  END IF;

  ALTER TABLE "users" ALTER COLUMN "password" DROP NOT NULL;
  ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "clerk_user_id" text;
  CREATE UNIQUE INDEX IF NOT EXISTS "users_username_lower_unique" ON "users" USING btree (lower("username"));

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = '"users"'::regclass
      AND conname = 'users_clerk_user_id_unique'
  ) THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_clerk_user_id_unique" UNIQUE ("clerk_user_id");
  END IF;
END
$migration$;
