import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import type { Express, RequestHandler } from "express";
import session from "express-session";
import { scrypt, randomBytes, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { storage } from "./storage";
import { registerUserSchema } from "@shared/schema";
import { USER_USERNAME_LOWER_UNIQUE, USER_USERNAME_UNIQUE } from "@shared/clerk-users";
import { errorChain } from "./errorLog";
import { sanitizeUser, type PublicUser } from "./sanitizeUser";
import { sessionStore } from "./sessionStore";
import { resolveSessionSecret } from "./sessionSecret";

declare global {
  namespace Express {
    // req.user is always a PublicUser; credentials are never attached to the request.
    interface User extends PublicUser {}
  }
}

const scryptAsync = promisify(scrypt);

function isUsernameConflict(error: unknown): boolean {
  return errorChain(error).some((item) =>
    item.code === "23505" &&
    (item.constraint === USER_USERNAME_LOWER_UNIQUE || item.constraint === USER_USERNAME_UNIQUE)
  );
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const buf = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${buf.toString("hex")}.${salt}`;
}

async function comparePasswords(supplied: string, stored: string) {
  const [hashed, salt] = stored.split(".");
  const hashedBuf = Buffer.from(hashed, "hex");
  const suppliedBuf = (await scryptAsync(supplied, salt, 64)) as Buffer;
  return timingSafeEqual(hashedBuf, suppliedBuf);
}

let sessionMiddleware: RequestHandler | null = null;

/**
 * Single express-session middleware (same store, secret, and cookie settings)
 * shared by HTTP routes and the `/ws` upgrade in server/websocket.ts, so a
 * WebSocket is authenticated by the same session cookie as `/api/*`.
 */
export function getSessionMiddleware(): RequestHandler {
  if (sessionMiddleware) return sessionMiddleware;

  const isProduction = process.env.NODE_ENV === "production";

  const sessionSettings: session.SessionOptions = {
    secret: resolveSessionSecret(),
    resave: false,
    saveUninitialized: false,
    store: sessionStore,
    cookie: {
      secure: isProduction, // Only use secure cookies in production
      httpOnly: true,
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
      sameSite: isProduction ? 'strict' : 'lax'
    },
    name: 'connect.sid' // Changed from 'sid' to match the default used by express-session
  };

  sessionMiddleware = session(sessionSettings);
  return sessionMiddleware;
}

export async function setupAuth(app: Express) {
  const isProduction = process.env.NODE_ENV === "production";

  // Only set trust proxy in production
  if (isProduction) {
    app.set('trust proxy', 1);
  }

  app.use(getSessionMiddleware());
  app.use(passport.initialize());
  app.use(passport.session());

  passport.use(
    new LocalStrategy(async (username, password, done) => {
      try {
        const credentials = await storage.getUserCredentials(username);
        if (!credentials || !(await comparePasswords(password, credentials.password))) {
          return done(null, false);
        }
        const user = await storage.getUser(credentials.id);
        if (!user) {
          return done(null, false);
        }
        return done(null, sanitizeUser(user));
      } catch (error) {
        return done(error);
      }
    }),
  );

  passport.serializeUser((user, done) => done(null, user.id));
  passport.deserializeUser(async (id: number, done) => {
    try {
      const user = await storage.getUser(id);
      done(null, user ? sanitizeUser(user) : false);
    } catch (error) {
      done(error);
    }
  });

  app.post("/api/register", async (req, res, next) => {
    try {
      const parsed = registerUserSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid registration data" });
      }

      const { username, password, avatarUrl, bio } = parsed.data;

      const existingUser = await storage.usernameExists(username);
      if (existingUser) {
        return res.status(400).json({ message: "Username already exists" });
      }

      const hashedPassword = await hashPassword(password);
      let user: PublicUser;
      try {
        user = await storage.createUser({
          username,
          password: hashedPassword,
          ...(avatarUrl !== undefined ? { avatarUrl } : {}),
          ...(bio !== undefined ? { bio } : {}),
        });
      } catch (error) {
        if (isUsernameConflict(error)) {
          return res.status(400).json({ message: "Username already exists" });
        }
        throw error;
      }

      const safeUser = sanitizeUser(user);

      req.login(safeUser, (err) => {
        if (err) return next(err);
        res.status(201).json(safeUser);
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/login", passport.authenticate("local"), (req, res) => {
    res.status(200).json(sanitizeUser(req.user!));
  });

  app.post("/api/logout", (req, res, next) => {
    // Capture before destroy; needed to close every tab's /ws for this session.
    const sessionID = req.sessionID;
    req.logout((err) => {
      if (err) return next(err);
      req.session.destroy((destroyErr) => {
        if (destroyErr) return next(destroyErr);
        // Dynamic import avoids a load-time cycle with websocket.ts
        // (which imports getSessionMiddleware from this module).
        void import("./websocket")
          .then(({ closeWebSocketsForSession }) => {
            if (sessionID) closeWebSocketsForSession(sessionID);
          })
          .catch((closeErr) => {
            console.error("[Auth] Failed to close WebSockets on logout:", closeErr);
          });
        res.sendStatus(200);
      });
    });
  });

  app.get("/api/user", (req, res) => {
    if (!req.isAuthenticated()) return res.sendStatus(401);
    res.json(sanitizeUser(req.user));
  });
}
