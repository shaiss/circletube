import { HANDLE_MIN_LENGTH, HANDLE_MAX_LENGTH, RESERVED_HANDLES, isReservedHandle, normalize, validateHandle } from "@shared/handles";
import { insertUserSchema, registerUserSchema } from "@shared/schema";
import { sanitizeUser } from "../../sanitizeUser";

describe("handle validation", () => {
  it("normalizes surrounding whitespace and ASCII case", () => {
    expect(normalize("  Alice_123 \n")).toBe("alice_123");
    expect(normalize("ALICE")).toBe(normalize("alice"));
    const once = normalize(" MiXeD_Case ");
    expect(normalize(once)).toBe(once);
  });

  it("returns the normalized handle", () => {
    expect(validateHandle("  Alice_123 ")).toEqual({ ok: true, handle: "alice_123" });
    expect(validateHandle("abcdefghijklmnopqrst")).toEqual({ ok: true, handle: "abcdefghijklmnopqrst" });
    expect(validateHandle("0123456789_")).toEqual({ ok: true, handle: "0123456789_" });
  });

  it("accepts the minimum and maximum lengths", () => {
    expect(HANDLE_MIN_LENGTH).toBe(3);
    expect(HANDLE_MAX_LENGTH).toBe(20);
    expect(validateHandle("abc")).toEqual({ ok: true, handle: "abc" });
    expect(validateHandle("a".repeat(20))).toEqual({ ok: true, handle: "a".repeat(20) });
  });

  it.each(["", "a", "ab", "  ab  "])("rejects short handle %j", (input) => {
    expect(validateHandle(input)).toEqual({ ok: false, error: "too_short" });
  });

  it.each(["a".repeat(21), "a".repeat(100)])("rejects long handle %j", (input) => {
    expect(validateHandle(input)).toEqual({ ok: false, error: "too_long" });
  });

  it.each([
    "alice bob",
    "alice-bob",
    "alice.bob",
    "alice@example",
    "@alice",
    "alice\nbob",
    "alic\u00e9",
    "\u212aay",
    "\u0130stanbul",
    "alice\u0000",
    "alice\ud83d\ude00",
  ])("rejects invalid characters in %j", (input) => {
    expect(validateHandle(input)).toEqual({ ok: false, error: "invalid_characters" });
  });

  it.each([undefined, null, 123, true, {}, [], ["alice"]])("rejects non-string input %j", (input) => {
    expect(validateHandle(input)).toEqual({ ok: false, error: "invalid_type" });
  });

  const required = [
    "admin", "root", "support", "api", "circletube", "agapi", "clerk", "system",
    "ai_followers", "circles", "labs", "profile", "auth",
    "ai_collectives", "default_circle", "direct_chat", "followers", "health",
    "login", "logout", "nft", "notifications", "posts", "register", "tools", "user",
  ];

  it.each(required)("reserves %s regardless of case or surrounding whitespace", (input) => {
    expect(validateHandle(input)).toEqual({ ok: false, error: "reserved" });
    expect(validateHandle(" " + input.toUpperCase() + " ")).toEqual({ ok: false, error: "reserved" });
    expect(isReservedHandle(input.toUpperCase())).toBe(true);
  });

  it.each([...RESERVED_HANDLES].filter((h) => /^[a-z0-9_]{3,20}$/.test(h)))("rejects reserved handle %s", (input) => {
    expect(validateHandle(input)).toEqual({ ok: false, error: "reserved" });
  });

  it("only reserves exact matches", () => {
    expect(RESERVED_HANDLES).toEqual(expect.arrayContaining(required));
    expect(new Set(RESERVED_HANDLES).size).toBe(RESERVED_HANDLES.length);
    expect(validateHandle("admin_user")).toEqual({ ok: true, handle: "admin_user" });
    expect(validateHandle("myadmin")).toEqual({ ok: true, handle: "myadmin" });
    expect(isReservedHandle("constructor")).toBe(false);
    expect(validateHandle("__proto__")).toEqual({ ok: true, handle: "__proto__" });
  });
});

describe("existing user input schemas", () => {
  it("still requires a password string for login and registration", () => {
    for (const schema of [insertUserSchema, registerUserSchema]) {
      expect(schema.safeParse({ username: "Alice", password: "example" }).success).toBe(true);
      expect(schema.safeParse({ username: "Alice" }).success).toBe(false);
      expect(schema.safeParse({ username: "Alice", password: null }).success).toBe(false);
    }
  });

  it("does not accept a Clerk id during registration", () => {
    expect(registerUserSchema.safeParse({
      username: "Alice",
      password: "example",
      clerkUserId: "user_example",
    }).success).toBe(false);
  });

  it("keeps existing usernames valid for login and registration", () => {
    for (const schema of [insertUserSchema, registerUserSchema]) {
      expect(schema.safeParse({ username: "Existing-User", password: "example" }).success).toBe(true);
    }
  });

  it("keeps Clerk ids out of public user responses", () => {
    const result = sanitizeUser({
      id: 1,
      username: "alice",
      password: null,
      clerkUserId: "user_example",
      avatarUrl: null,
      bio: null,
      createdAt: null,
    });
    expect(result).toEqual({
      id: 1,
      username: "alice",
      avatarUrl: null,
      bio: null,
      createdAt: null,
    });
  });
});
