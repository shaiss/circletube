ALTER TABLE "users" ALTER COLUMN "password" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "users" ADD COLUMN "clerk_user_id" text;
--> statement-breakpoint

CREATE UNIQUE INDEX "users_username_lower_unique" ON "users" USING btree (lower("username"));
--> statement-breakpoint

ALTER TABLE "users" ADD CONSTRAINT "users_clerk_user_id_unique" UNIQUE("clerk_user_id");
