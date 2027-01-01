import type { User } from "./schema";

/** Internal mapping result. Never send clerkUserId in an API response. */
export type ClerkUserMapping = Pick<User, "id" | "username"> & { clerkUserId: string };

/** A separate new row for a verified Clerk user. Has no password. */
export type InsertClerkUser = {
  clerkUserId: string;
  username: string;
};

export type ClerkUserCreateResult =
  | { status: "created"; user: ClerkUserMapping }
  | { status: "existing"; user: ClerkUserMapping }
  | { status: "username_taken" };

/**
 * Storage contract for the next phase.
 * Lookups and provisioning must match only on the verified Clerk user id.
 * A username collision never returns or updates the row that owns that username.
 */
export interface ClerkUserStorage {
  getUserByClerkUserId(clerkUserId: string): Promise<ClerkUserMapping | undefined>;
  getUserByHandle(normalizedHandle: string): Promise<Pick<User, "id" | "username"> | undefined>;
  createUserFromClerk(input: InsertClerkUser): Promise<ClerkUserCreateResult>;
}

export const USER_CLERK_ID_UNIQUE = "users_clerk_user_id_unique";
export const USER_USERNAME_UNIQUE = "users_username_unique";
export const USER_USERNAME_LOWER_UNIQUE = "users_username_lower_unique";
