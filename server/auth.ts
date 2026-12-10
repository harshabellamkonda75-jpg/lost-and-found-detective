import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import type { PublicUser, UserRole } from '../shared/types.ts';
import type { UserRow } from './db.ts';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours
const SCRYPT_KEYLEN = 64;

export interface AuthenticatedRequest extends Request {
  user?: PublicUser;
  sessionTokenHash?: string;
}

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
}

export function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  return new Promise((resolve) => {
    if (!storedHash || !storedHash.includes(':')) {
      resolve(false);
      return;
    }
    const [salt, expectedHex] = storedHash.split(':');
    if (!salt || !expectedHex) {
      resolve(false);
      return;
    }
    const expectedBuffer = Buffer.from(expectedHex, 'hex');
    crypto.scrypt(password, salt, expectedBuffer.length, (err, derivedKey) => {
      if (err || derivedKey.length !== expectedBuffer.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derivedKey, expectedBuffer));
    });
  });
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(token).digest('hex');
}

export function createSession(db: Database.Database, userId: string): { token: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.prepare(`
    DELETE FROM sessions WHERE expires_at <= ?
  `).run(now.toISOString());

  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt, now.toISOString());

  return { token: rawToken, expiresAt };
}

export function revokeSession(db: Database.Database, tokenHash: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    userId: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role as UserRole,
    createdAt: row.created_at,
    isSystemProfile: row.password_hash === null,
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  return token.length >= 16 && token.length <= 256 ? token : null;
}

export function createAttachAuth(db: Database.Database) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      next();
      return;
    }

    const tokenHash = hashSessionToken(token);
    const nowIso = new Date().toISOString();

    const row = db
      .prepare(`
        SELECT u.user_id, u.name, u.email, u.password_hash, u.role, u.created_at
        FROM sessions s
        INNER JOIN users u ON u.user_id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.password_hash IS NOT NULL
      `)
      .get(tokenHash, nowIso) as UserRow | undefined;

    if (row) {
      req.user = toPublicUser(row);
      req.sessionTokenHash = tokenHash;
    }

    next();
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
    return;
  }
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges are required for this action.' });
    return;
  }
  next();
}

/**
 * Simple in-memory fixed-window rate limiter keyed by caller IP and optional user ID.
 */
export function createRateLimiter(options: { windowMs: number; max: number; label: string }) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${req.user?.userId ?? 'anon'}:${req.ip ?? 'local'}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      if (buckets.size > 2000) {
        for (const [bucketKey, value] of buckets.entries()) {
          if (value.resetAt <= now) buckets.delete(bucketKey);
        }
      }
      next();
      return;
    }

    if (existing.count >= options.max) {
      const retrySeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySeconds));
      res.status(429).json({
        error: `Too many ${options.label} requests. Please wait ${retrySeconds} seconds and try again.`,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}
