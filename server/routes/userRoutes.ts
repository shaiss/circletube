import { Router } from 'express';
import { storage } from '../storage';
import { requireAuth } from './middleware';
import { User } from '@shared/schema';
import { sanitizeUser } from '../sanitizeUser';

const router = Router();

/**
 * PATCH /api/user/profile - Update user profile
 */
router.patch('/profile', requireAuth, async (req, res) => {
  console.log("[API] PATCH /api/user/profile - Request received");
  
  try {
    const updates: Partial<Pick<User, "avatarUrl" | "bio">> = {};
    
    // Only include provided fields
    if (req.body.avatarUrl !== undefined) {
      updates.avatarUrl = req.body.avatarUrl;
    }
    
    if (req.body.bio !== undefined) {
      updates.bio = req.body.bio;
    }
    
    // Update the user profile
    const updatedUser = await storage.updateUser(req.user!.id, updates);
    console.log("[API] User profile updated successfully");
    
    res.json(sanitizeUser(updatedUser));
  } catch (error) {
    const err = (typeof error === "object" && error !== null ? error : {}) as {
      message?: unknown;
      code?: unknown;
      cause?: unknown;
      params?: unknown;
      query?: unknown;
    };
    const cause = (typeof err.cause === "object" && err.cause !== null ? err.cause : {}) as { code?: unknown };
    const rawCode = err.code ?? cause.code;
    const code = typeof rawCode === "string" || typeof rawCode === "number" ? rawCode : undefined;
    const isQueryError = typeof err.query === "string" && "params" in err;
    const message = isQueryError
      ? "Database query failed"
      : typeof err.message === "string" ? err.message : "Unknown error";
    console.error("[API] Error updating user profile:", { message, code });
    res.status(500).json({ message: "Failed to update user profile" });
  }
});

export default router;