import express from "express";
import request from "supertest";
import { inspect } from "util";

const mockQueries: { sql: string; params: unknown[] }[] = [];
const mockState: {
  users: { id: number; username: string; password: string }[];
  insertError: unknown;
  skipLookup: boolean;
} = { users: [], insertError: undefined, skipLookup: false };

jest.mock("../../db", () => {
  const { drizzle } = require("drizzle-orm/pg-proxy");
  const db = drizzle(async (query: string, params: unknown[]) => {
    mockQueries.push({ sql: query, params });
    if (query.startsWith("select")) {
      if (query.indexOf("lower(") !== -1) {
        if (mockState.skipLookup) return { rows: [] };
        const wanted = String(params[0]).toLowerCase();
        return { rows: mockState.users.filter((u) => u.username.toLowerCase() === wanted).map((u) => [u.id]) };
      }
      const found = mockState.users.filter((u) => u.username === params[0]);
      if (query.startsWith('select "id", "password"')) {
        return { rows: found.map((u) => [u.id, u.password]) };
      }
      return { rows: found.map((u) => [u.id, u.username, null, null, null]) };
    }
    if (query.startsWith("insert")) {
      if (mockState.insertError) throw mockState.insertError;
      const name = String(params[0]);
      const exact = mockState.users.some((u) => u.username === name);
      const folded = mockState.users.some((u) => u.username.toLowerCase() === name.toLowerCase());
      if (exact || folded) {
        throw Object.assign(new Error("duplicate key value violates unique constraint"), {
          code: "23505",
          severity: "ERROR",
          constraint: exact ? "users_username_unique" : "users_username_lower_unique",
        });
      }
      mockState.users.push({ id: mockState.users.length + 1, username: name, password: String(params[1]) });
      return { rows: [[mockState.users.length, name, null, null, null]] };
    }
    if (query.startsWith("update")) throw mockState.insertError;
    throw new Error("Unexpected query");
  });
  return { db };
});

import { DrizzleQueryError } from "drizzle-orm/errors";
import { setupAuth } from "../../auth";
import { apiErrorHandler } from "../../errorHandler";
import { DatabaseStorage } from "../../storage";

const HASH = "a1b2c3d4".repeat(8) + "." + "0123456789abcdef".repeat(2);

function pgError(code: string, constraint?: string) {
  return Object.assign(new Error("invalid input: " + HASH), {
    code,
    constraint,
    severity: "ERROR",
    detail: HASH,
  });
}

function queryError(cause: Error) {
  return new DrizzleQueryError('insert into "users" ("username", "password") values ($1, $2)', ["Alice", HASH], cause);
}

let pendingError: unknown;

describe("registration username conflicts and error logging", () => {
  let app: express.Express;
  let errorSpy: jest.SpyInstance;
  let logSpy: jest.SpyInstance;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "unit-test-session-secret";
    app = express();
    app.use(express.json());
    await setupAuth(app);
    app.get("/throw", (_req, _res, next) => next(pendingError));
    app.use(apiErrorHandler);
  });

  beforeEach(() => {
    mockQueries.length = 0;
    mockState.users = [{
      id: 1,
      username: "Alice",
      password: "stored-fixture",
    }];
    mockState.insertError = undefined;
    mockState.skipLookup = false;
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    errorSpy.mockRestore();
    logSpy.mockRestore();
  });

  const register = (username: string) =>
    request(app).post("/api/register").send({ username, password: "example-password" });

  function expectCleanLog() {
    const text = inspect([errorSpy.mock.calls, logSpy.mock.calls], { depth: null });
    expect(text).not.toContain(HASH);
    expect(text).not.toMatch(/[a-f0-9]{64}/i);
    expect(text).not.toContain("Failed query");
    expect(text).not.toContain("params:");
    expect(text).not.toContain("insert into");
    expect(text).not.toContain("detail");
  }

  it.each(["ALICE", "alice", "aLiCe", "Alice"])("returns 400 for existing username %s before inserting", async (username) => {
    const res = await register(username);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Username already exists" });
    expect(mockQueries[0]).toEqual({
      sql: 'select "id" from "users" where lower("users"."username") = lower($1) limit $2',
      params: [username, 1],
    });
    expect(mockQueries.some((q) => q.sql.startsWith("insert"))).toBe(false);
  });

  it.each(["ALICE", "Alice"])("returns 400 when another request creates %s first", async (username) => {
    mockState.skipLookup = true;
    const res = await register(username);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Username already exists" });
    expect(mockQueries.some((q) => q.sql.startsWith("insert"))).toBe(true);
    expect(mockState.users).toHaveLength(1);
  });

  it.each(["users_username_lower_unique", "users_username_unique"])("returns 400 for a direct unique violation on %s", async (constraint) => {
    const { storage } = require("../../storage");
    const spy = jest.spyOn(storage, "createUser").mockRejectedValue(pgError("23505", constraint));
    try {
      const res = await register("Bob");
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: "Username already exists" });
    } finally {
      spy.mockRestore();
    }
  });

  it("creates a user with an unused username", async () => {
    const res = await register("Bob");
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ username: "Bob" });
  });

  it("keeps login and exact username lookups case-sensitive", async () => {
    const storage = new DatabaseStorage();
    await storage.getUserCredentials("Alice");
    await storage.getUserByUsername("alice");
    expect(mockQueries).toEqual([
      { sql: 'select "id", "password" from "users" where "users"."username" = $1', params: ["Alice"] },
      { sql: 'select "id", "username", "avatar_url", "bio", "created_at" from "users" where "users"."username" = $1', params: ["alice"] },
    ]);
    mockQueries.length = 0;
    const variant = await request(app).post("/api/login").send({ username: "alice", password: "example-password" });
    expect(variant.status).toBe(401);
    expect(mockQueries[0].sql).toContain('"users"."username" = $1');
    expect(mockQueries[0].params).toEqual(["alice"]);
  });

  it.each([
    ["other unique constraint", "23505", "users_pkey"],
    ["other database error", "22P02", "users_username_unique"],
    ["foreign key error", "23503", "users_username_lower_unique"],
  ])("returns 500 and logs only safe fields for %s", async (_name, code, constraint) => {
    mockState.insertError = pgError(code, constraint);
    const res = await register("Bob");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: "Internal Server Error" });
    expect(errorSpy).toHaveBeenCalledWith("Error handling request:", { message: "Database query failed", code });
    expectCleanLog();
  });

  it("logs only safe fields when the inserted parameters fail", async () => {
    mockState.insertError = Object.assign(new Error("database unavailable"), { code: "08006", severity: "ERROR" });
    const { storage } = require("../../storage");
    const spy = jest.spyOn(storage, "createUser").mockRejectedValue(queryError(mockState.insertError as Error));
    try {
      const res = await register("Bob");
      expect(res.status).toBe(500);
      expect(errorSpy).toHaveBeenCalledWith("Error handling request:", { message: "Database query failed", code: "08006" });
      expectCleanLog();
    } finally {
      spy.mockRestore();
    }
  });

  it("logs only safe fields when updating a user fails", async () => {
    mockState.insertError = pgError("23505", "users_username_unique");
    await expect(new DatabaseStorage().updateUser(1, { bio: HASH })).rejects.toBeDefined();
    expect(errorSpy).toHaveBeenCalledWith("[Storage] Error updating user:", { message: "Database query failed", code: "23505" });
    expectCleanLog();
  });

  it.each([
    ["wrapped Drizzle error", () => queryError(pgError("23505", "users_username_unique")), { message: "Database query failed", code: "23505" }],
    ["Drizzle error without cause", () => new DrizzleQueryError('insert into "users" values ($1)', [HASH]), { message: "Database query failed", code: undefined }],
    ["direct database error", () => pgError("22P02"), { message: "Database query failed", code: "22P02" }],
    ["outer wrapper", () => new Error("Request failed", { cause: queryError(pgError("23505")) }), { message: "Database query failed", code: "23505" }],
    ["message-only query error", () => new Error("Failed query: insert into users params: " + HASH), { message: "Database query failed", code: undefined }],
    ["ordinary error", () => new Error("Service unavailable"), { message: "Service unavailable", code: undefined }],
    ["non-error", () => ({ detail: HASH }), { message: "Unknown error", code: undefined }],
  ])("global handler logs message and code for %s", async (_name, makeError, expected) => {
    pendingError = (makeError as () => unknown)();
    const res = await request(app).get("/throw");
    expect(res.status).toBe(500);
    expect(errorSpy).toHaveBeenCalledWith("Error handling request:", expected);
    expectCleanLog();
  });

  it("does not log malformed request bodies", async () => {
    const res = await request(app).post("/api/register").set("Content-Type", "application/json").send('{"value": ' + HASH + "}");
    expect(res.status).toBe(400);
    expectCleanLog();
  });
});
