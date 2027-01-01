export const HANDLE_MIN_LENGTH = 3;
export const HANDLE_MAX_LENGTH = 20;

/** Route names whose hyphenated form is also represented with underscores below. */
export const RESERVED_HANDLES: readonly string[] = Object.freeze([
  "admin",
  "root",
  "support",
  "api",
  "circletube",
  "agapi",
  "clerk",
  "system",
  // Client routes
  "ai_followers",
  "ai-followers",
  "circles",
  "labs",
  "profile",
  "auth",
  // Server routes and static paths
  "ai_collectives",
  "ai-collectives",
  "analyze_metric",
  "analyze-metric",
  "analyze_recommendation",
  "analyze-recommendation",
  "assets",
  "default_circle",
  "default-circle",
  "direct_chat",
  "direct-chat",
  "followers",
  "health",
  "lab_analysis",
  "lab-analysis",
  "login",
  "logout",
  "nft",
  "notifications",
  "posts",
  "register",
  "src",
  "test_openai",
  "test-openai",
  "tools",
  "user",
  // Sign-in routes
  "sign_in",
  "sign_out",
  "sign_up",
]);

const reserved = new Set(RESERVED_HANDLES);

export type HandleError = "invalid_type" | "too_short" | "too_long" | "invalid_characters" | "reserved";

export type HandleResult =
  | { ok: true; handle: string }
  | { ok: false; error: HandleError };

/**
 * Trim surrounding whitespace and lowercase ASCII letters only.
 * Other characters are left unchanged so that validation rejects them.
 */
export function normalize(input: string): string {
  return input.trim().replace(/[A-Z]/g, (c) => c.toLowerCase());
}

export function isReservedHandle(input: string): boolean {
  return reserved.has(normalize(input));
}

export function validateHandle(input: unknown): HandleResult {
  if (typeof input !== "string") return { ok: false, error: "invalid_type" };
  const handle = normalize(input);
  if (handle.length < HANDLE_MIN_LENGTH) return { ok: false, error: "too_short" };
  if (handle.length > HANDLE_MAX_LENGTH) return { ok: false, error: "too_long" };
  if (!/^[a-z0-9_]+$/.test(handle)) return { ok: false, error: "invalid_characters" };
  if (reserved.has(handle)) return { ok: false, error: "reserved" };
  return { ok: true, handle };
}
