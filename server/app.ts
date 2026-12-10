import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type Database from 'better-sqlite3';
import {
  type AuditLogRecord,
  type ItemCategory,
  type ItemRecord,
  type MatchRecord,
  type NotificationRecord,
  type PublicStats,
  type RecoveryRecord,
  type VerificationRecord,
} from '../shared/types.ts';
import {
  approveRecoverySchema,
  claimAdminSchema,
  createItemSchema,
  formatZodError,
  imageDataUrlSchema,
  loginSchema,
  redactSensitiveText,
  registerSchema,
  rejectRecoverySchema,
  submitVerificationSchema,
  updateItemSchema,
  updateRoleSchema,
} from '../shared/validation.ts';
import {
  createAttachAuth,
  createRateLimiter,
  createSession,
  hashPassword,
  requireAdmin,
  requireAuth,
  revokeSession,
  timingSafeStringEqual,
  toPublicUser,
  verifyPassword,
  type AuthenticatedRequest,
} from './auth.ts';
import { initDatabase, writeAuditLog, type ItemRow, type MatchRow, type UserRow } from './db.ts';
import { AiServiceError, analyzeItemPhoto, isGeminiConfigured } from './gemini.ts';
import {
  createDeduplicatedNotification,
  parseCharacteristics,
  runMatchingForItem,
} from './matching.ts';
import {
  decodeAndValidateImageDataUrl,
  resolveSafeUploadFile,
  saveValidatedUpload,
} from './uploads.ts';

export interface CreateAppOptions {
  dbPath?: string;
  uploadsDir?: string;
  seedDemoCatalog?: boolean;
  disableRateLimit?: boolean;
}

function serializeItem(
  row: ItemRow,
  viewer?: { userId: string; role: 'student' | 'admin' }
): ItemRecord {
  const isOwner = Boolean(viewer && viewer.userId === row.user_id);
  const isAdmin = Boolean(viewer && viewer.role === 'admin');
  const canSeePrivate = isOwner || isAdmin;

  return {
    itemId: row.item_id,
    reportType: row.report_type,
    itemName: redactSensitiveText(row.item_name),
    description: redactSensitiveText(row.description),
    privateDetails: canSeePrivate ? row.private_details : null,
    aiCharacteristics: parseCharacteristics(row.ai_characteristics_json),
    imageUrl: row.image_url,
    category: row.category as ItemCategory,
    color: row.color,
    location: row.location,
    timestamp: row.timestamp,
    userId: canSeePrivate ? row.user_id : 'protected',
    reporterName: row.reporter_name ?? 'Campus Member',
    status: row.status,
    createdAt: row.created_at,
    hasPrivateDetails: row.private_details.trim().length > 0,
    isOwner,
  };
}

function safeJsonArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function hydrateMatch(
  db: Database.Database,
  matchRow: MatchRow,
  viewer: { userId: string; role: 'student' | 'admin' }
): MatchRecord | null {
  const lostRow = db
    .prepare(`
      SELECT i.*, u.name as reporter_name
      FROM items i
      INNER JOIN users u ON u.user_id = i.user_id
      WHERE i.item_id = ?
    `)
    .get(matchRow.lost_item_id) as ItemRow | undefined;

  const foundRow = db
    .prepare(`
      SELECT i.*, u.name as reporter_name
      FROM items i
      INNER JOIN users u ON u.user_id = i.user_id
      WHERE i.item_id = ?
    `)
    .get(matchRow.found_item_id) as ItemRow | undefined;

  if (!lostRow || !foundRow) return null;

  const existingVerification = db
    .prepare(`
      SELECT verification_id
      FROM verifications
      WHERE match_id = ? AND claimant_user_id = ?
      ORDER BY created_at DESC
      LIMIT 1
    `)
    .get(matchRow.match_id, viewer.userId) as { verification_id: string } | undefined;

  return {
    matchId: matchRow.match_id,
    lostItemId: matchRow.lost_item_id,
    foundItemId: matchRow.found_item_id,
    matchScore: matchRow.match_score,
    scoringMethod: matchRow.scoring_method,
    matchReasons: safeJsonArray(matchRow.match_reasons_json),
    suggestedQuestions: safeJsonArray(matchRow.suggested_questions_json),
    verificationStatus: matchRow.verification_status,
    createdAt: matchRow.created_at,
    updatedAt: matchRow.updated_at,
    lostItem: serializeItem(lostRow, viewer),
    foundItem: serializeItem(foundRow, viewer),
    hasUserVerification: Boolean(existingVerification),
    verificationId: existingVerification?.verification_id ?? null,
  };
}

export function createApp(options?: CreateAppOptions): {
  app: express.Express;
  db: Database.Database;
  uploadsDir: string;
} {
  const dbPath = options?.dbPath ?? path.resolve(process.cwd(), 'data', 'lost_and_found.db');
  const uploadsDir = options?.uploadsDir ?? path.resolve(process.cwd(), 'data', 'uploads');
  const db = initDatabase(dbPath, { seedDemoCatalog: options?.seedDemoCatalog ?? true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers (omitting X-Frame-Options so iframe preview embeds cleanly).
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Strict same-origin check for cross-origin API calls (never wildcard CORS with auth).
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin) {
      const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
      const host = forwardedHost || req.headers.host;
      try {
        const originUrl = new URL(origin);
        const appUrlHost = process.env.APP_URL ? new URL(process.env.APP_URL).host : null;
        if (host && (originUrl.host === host || (appUrlHost && originUrl.host === appUrlHost))) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        } else {
          res.status(403).json({ error: 'Cross-origin API request rejected.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid request origin.' });
        return;
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const largeJsonParser = express.json({ limit: '8mb' });
  const standardJsonParser = express.json({ limit: '256kb' });

  app.use((req, res, next) => {
    if (req.path === '/api/uploads' || req.path === '/api/ai/analyze-image') {
      largeJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });

  app.use(createAttachAuth(db));

  const noopMiddleware = (_req: Request, _res: Response, next: NextFunction) => next();
  const authLimiter = options?.disableRateLimit
    ? noopMiddleware
    : createRateLimiter({ windowMs: 60_000, max: 30, label: 'authentication' });
  const aiLimiter = options?.disableRateLimit
    ? noopMiddleware
    : createRateLimiter({ windowMs: 60_000, max: 12, label: 'AI analysis' });

  // ------------------------------------------------------------------
  // Public stats & configuration status (zero PII, zero secret values)
  // ------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', aiConfigured: isGeminiConfigured() });
  });

  app.get('/api/stats/public', (_req, res) => {
    const openLostCount = (
      db.prepare(`SELECT COUNT(*) as c FROM items WHERE report_type = 'lost' AND status IN ('open', 'matched')`).get() as { c: number }
    ).c;
    const openFoundCount = (
      db.prepare(`SELECT COUNT(*) as c FROM items WHERE report_type = 'found' AND status IN ('open', 'matched')`).get() as { c: number }
    ).c;
    const activeMatchesCount = (
      db
        .prepare(`SELECT COUNT(*) as c FROM matches WHERE verification_status IN ('unverified', 'pending_review')`)
        .get() as { c: number }
    ).c;
    const recoveredCount = (
      db.prepare(`SELECT COUNT(*) as c FROM items WHERE status = 'recovered'`).get() as { c: number }
    ).c;

    const payload: PublicStats = {
      openLostCount,
      openFoundCount,
      activeMatchesCount,
      recoveredCount,
    };
    res.json(payload);
  });

  // ------------------------------------------------------------------
  // Authentication & first-run administrator claim
  // ------------------------------------------------------------------
  app.get('/api/auth/admin-bootstrap-status', (_req, res) => {
    const row = db
      .prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND password_hash IS NOT NULL`)
      .get() as { c: number };
    const hasAdmin = row.c > 0;
    const passcodeConfigured = Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim());
    res.json({
      hasAdmin,
      requiresPasscode: passcodeConfigured,
      canClaim: !hasAdmin || passcodeConfigured,
    });
  });

  app.post('/api/auth/register', authLimiter, async (req: Request, res: Response) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const { name, email, password } = parsed.data;
    const existing = db.prepare('SELECT user_id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    try {
      const passwordHash = await hashPassword(password);
      const userId = `usr-${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = new Date().toISOString();

      // Always register with student role server-side (never accept role from request body).
      db.prepare(`
        INSERT INTO users (user_id, name, email, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, 'student', ?)
      `).run(userId, name, email, passwordHash, createdAt);

      writeAuditLog(
        db,
        userId,
        'USER_REGISTERED',
        'user',
        userId,
        'New student account registered.',
        crypto.randomUUID()
      );

      const session = createSession(db, userId);
      res.status(201).json({
        token: session.token,
        expiresAt: session.expiresAt,
        user: { userId, name, email, role: 'student', createdAt },
      });
    } catch {
      res.status(500).json({ error: 'Could not complete registration. Please try again.' });
    }
  });

  app.post('/api/auth/claim-admin', authLimiter, async (req: Request, res: Response) => {
    const parsed = claimAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const configuredPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim() ?? '';
    const adminCount = (
      db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND password_hash IS NOT NULL`).get() as { c: number }
    ).c;

    if (configuredPasscode.length > 0) {
      if (!parsed.data.passcode || !timingSafeStringEqual(parsed.data.passcode, configuredPasscode)) {
        res.status(403).json({ error: 'Invalid administrator setup passcode.' });
        return;
      }
    } else if (adminCount > 0) {
      res.status(403).json({
        error: 'Initial administrator setup has already been claimed. Ask an existing administrator to assign your role.',
      });
      return;
    }

    const { name, email, password } = parsed.data;
    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
    if (existing) {
      res.status(409).json({ error: 'That email address is already registered.' });
      return;
    }

    try {
      const passwordHash = await hashPassword(password);
      const userId = `adm-${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = new Date().toISOString();

      const atomicInsert = db.transaction(() => {
        if (configuredPasscode.length === 0) {
          const check = db
            .prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND password_hash IS NOT NULL`)
            .get() as { c: number };
          if (check.c > 0) {
            throw new Error('ALREADY_CLAIMED');
          }
        }
        db.prepare(`
          INSERT INTO users (user_id, name, email, password_hash, role, created_at)
          VALUES (?, ?, ?, ?, 'admin', ?)
        `).run(userId, name, email, passwordHash, createdAt);
      });

      atomicInsert();

      writeAuditLog(
        db,
        userId,
        'ADMIN_CLAIMED',
        'user',
        userId,
        'Administrator account provisioned.',
        crypto.randomUUID()
      );

      const session = createSession(db, userId);
      res.status(201).json({
        token: session.token,
        expiresAt: session.expiresAt,
        user: { userId, name, email, role: 'admin', createdAt },
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_CLAIMED') {
        res.status(403).json({ error: 'Initial administrator setup has already been claimed.' });
        return;
      }
      res.status(500).json({ error: 'Could not complete administrator setup.' });
    }
  });

  app.post('/api/auth/login', authLimiter, async (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const { email, password } = parsed.data;
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;

    if (!row || !row.password_hash) {
      res.status(401).json({ error: 'Invalid email address or password.' });
      return;
    }

    const valid = await verifyPassword(password, row.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email address or password.' });
      return;
    }

    const session = createSession(db, row.user_id);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: toPublicUser(row),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.sessionTokenHash) {
      revokeSession(db, req.sessionTokenHash);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user, aiConfigured: isGeminiConfigured() });
  });

  // ------------------------------------------------------------------
  // Secure image uploads & confined download route
  // ------------------------------------------------------------------
  app.post('/api/uploads', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = imageDataUrlSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    try {
      const decoded = decodeAndValidateImageDataUrl(parsed.data.dataUrl);
      const saved = saveValidatedUpload(uploadsDir, decoded);
      res.status(201).json(saved);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid image upload.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/uploads/:filename', (req: Request, res: Response) => {
    const rawParam = Array.isArray(req.params.filename) ? req.params.filename[0] : req.params.filename;
    const resolved = resolveSafeUploadFile(uploadsDir, rawParam ?? '');
    if (!resolved) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }

    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(resolved.filePath);
  });

  // ------------------------------------------------------------------
  // Server-side Gemini multimodal image inspection
  // ------------------------------------------------------------------
  app.post('/api/ai/analyze-image', requireAuth, aiLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = imageDataUrlSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    let decoded;
    try {
      decoded = decodeAndValidateImageDataUrl(parsed.data.dataUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image format.' });
      return;
    }

    try {
      const analysis = await analyzeItemPhoto(decoded.buffer.toString('base64'), decoded.mimeType);
      res.json({ analysis });
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({
        error: 'Unable to analyze this image right now. You may enter item details manually.',
        code: 'AI_UPSTREAM_ERROR',
      });
    }
  });

  // ------------------------------------------------------------------
  // Lost & Found item reports
  // ------------------------------------------------------------------
  app.get('/api/items', (req: AuthenticatedRequest, res: Response) => {
    const reportType = typeof req.query.reportType === 'string' ? req.query.reportType : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const queryText = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 60;
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 60;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (reportType === 'lost' || reportType === 'found') {
      conditions.push('i.report_type = ?');
      params.push(reportType);
    }
    if (category && category !== 'all') {
      conditions.push('i.category = ?');
      params.push(category);
    }
    if (status === 'open' || status === 'matched' || status === 'recovered' || status === 'closed') {
      conditions.push('i.status = ?');
      params.push(status);
    } else if (req.user?.role !== 'admin') {
      conditions.push("i.status != 'closed'");
    }
    if (queryText) {
      const pattern = `%${queryText}%`;
      conditions.push(
        '(LOWER(i.item_name) LIKE ? OR LOWER(i.description) LIKE ? OR LOWER(i.location) LIKE ? OR LOWER(i.color) LIKE ? OR LOWER(i.category) LIKE ?)'
      );
      params.push(pattern, pattern, pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(`
        SELECT i.*, u.name as reporter_name
        FROM items i
        INNER JOIN users u ON u.user_id = i.user_id
        ${whereClause}
        ORDER BY i.created_at DESC
        LIMIT ?
      `)
      .all(...params, limit) as ItemRow[];

    res.json({ items: rows.map((row) => serializeItem(row, req.user)) });
  });

  app.get('/api/items/mine', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT i.*, u.name as reporter_name
        FROM items i
        INNER JOIN users u ON u.user_id = i.user_id
        WHERE i.user_id = ?
        ORDER BY i.created_at DESC
      `)
      .all(req.user!.userId) as ItemRow[];

    res.json({ items: rows.map((row) => serializeItem(row, req.user)) });
  });

  app.get('/api/items/:id', (req: AuthenticatedRequest, res: Response) => {
    const row = db
      .prepare(`
        SELECT i.*, u.name as reporter_name
        FROM items i
        INNER JOIN users u ON u.user_id = i.user_id
        WHERE i.item_id = ?
      `)
      .get(req.params.id) as ItemRow | undefined;

    if (!row) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }

    res.json({ item: serializeItem(row, req.user) });
  });

  app.post('/api/items', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = createItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const data = parsed.data;
    const itemId = `item-${crypto.randomUUID().slice(0, 12)}`;
    const createdAt = new Date().toISOString();
    const safeName = redactSensitiveText(data.itemName);
    const safeDescription = redactSensitiveText(data.description);
    const safeCharacteristics = data.aiCharacteristics.map((c) => redactSensitiveText(c));
    const normalizedTimestamp = new Date(data.timestamp).toISOString();

    db.prepare(`
      INSERT INTO items (
        item_id, report_type, item_name, description, private_details,
        ai_characteristics_json, image_url, category, color, location,
        timestamp, user_id, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
    `).run(
      itemId,
      data.reportType,
      safeName,
      safeDescription,
      data.privateDetails,
      JSON.stringify(safeCharacteristics),
      data.imageUrl ?? null,
      data.category,
      data.color,
      data.location,
      normalizedTimestamp,
      req.user!.userId,
      createdAt
    );

    writeAuditLog(
      db,
      req.user!.userId,
      data.reportType === 'lost' ? 'LOST_REPORT_CREATED' : 'FOUND_REPORT_CREATED',
      'item',
      itemId,
      `Submitted ${data.reportType} report "${safeName}" (${data.category}).`,
      crypto.randomUUID()
    );

    const inserted = db
      .prepare(`
        SELECT i.*, u.name as reporter_name
        FROM items i
        INNER JOIN users u ON u.user_id = i.user_id
        WHERE i.item_id = ?
      `)
      .get(itemId) as ItemRow;

    const matchRun = await runMatchingForItem(db, inserted, uploadsDir);

    const refreshed = db
      .prepare(`
        SELECT i.*, u.name as reporter_name
        FROM items i
        INNER JOIN users u ON u.user_id = i.user_id
        WHERE i.item_id = ?
      `)
      .get(itemId) as ItemRow;

    res.status(201).json({
      item: serializeItem(refreshed, req.user),
      matchRun,
    });
  });

  app.patch('/api/items/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const existing = db.prepare('SELECT * FROM items WHERE item_id = ?').get(req.params.id) as ItemRow | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }

    const isOwner = existing.user_id === req.user!.userId;
    const isAdmin = req.user!.role === 'admin';
    if (!isOwner && !isAdmin) {
      res.status(403).json({ error: 'You can only edit your own reports.' });
      return;
    }

    const parsed = updateItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const d = parsed.data;
    // Students cannot mark an item as recovered directly — requires administrator approval.
    if (d.status && !isAdmin && d.status !== 'open' && d.status !== 'closed') {
      res.status(403).json({
        error: 'Only an administrator can mark an item as recovered after ownership verification.',
      });
      return;
    }

    db.prepare(`
      UPDATE items
      SET item_name = ?,
          description = ?,
          private_details = ?,
          category = ?,
          color = ?,
          location = ?,
          timestamp = ?,
          status = ?
      WHERE item_id = ?
    `).run(
      d.itemName !== undefined ? redactSensitiveText(d.itemName) : existing.item_name,
      d.description !== undefined ? redactSensitiveText(d.description) : existing.description,
      d.privateDetails !== undefined ? d.privateDetails : existing.private_details,
      d.category ?? existing.category,
      d.color ?? existing.color,
      d.location ?? existing.location,
      d.timestamp ? new Date(d.timestamp).toISOString() : existing.timestamp,
      d.status ?? existing.status,
      existing.item_id
    );

    const updated = db
      .prepare(`
        SELECT i.*, u.name as reporter_name
        FROM items i
        INNER JOIN users u ON u.user_id = i.user_id
        WHERE i.item_id = ?
      `)
      .get(existing.item_id) as ItemRow;

    res.json({ item: serializeItem(updated, req.user) });
  });

  app.delete('/api/items/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const existing = db.prepare('SELECT * FROM items WHERE item_id = ?').get(req.params.id) as ItemRow | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }

    const isOwner = existing.user_id === req.user!.userId;
    const isAdmin = req.user!.role === 'admin';
    if (!isOwner && !isAdmin) {
      res.status(403).json({ error: 'You can only delete your own reports.' });
      return;
    }

    if (existing.status === 'recovered' && !isAdmin) {
      res.status(409).json({ error: 'Recovered records cannot be deleted by students.' });
      return;
    }

    db.prepare('DELETE FROM items WHERE item_id = ?').run(existing.item_id);
    writeAuditLog(
      db,
      req.user!.userId,
      'REPORT_DELETED',
      'item',
      existing.item_id,
      `Removed ${existing.report_type} report "${existing.item_name}".`,
      crypto.randomUUID()
    );
    res.json({ ok: true });
  });

  // ------------------------------------------------------------------
  // Potential match results
  // ------------------------------------------------------------------
  app.get('/api/matches', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const viewer = req.user!;
    const rows =
      viewer.role === 'admin'
        ? (db
            .prepare(`
              SELECT m.*
              FROM matches m
              WHERE m.verification_status != 'dismissed'
              ORDER BY m.match_score DESC, m.updated_at DESC
              LIMIT 100
            `)
            .all() as MatchRow[])
        : (db
            .prepare(`
              SELECT m.*
              FROM matches m
              INNER JOIN items l ON l.item_id = m.lost_item_id
              INNER JOIN items f ON f.item_id = m.found_item_id
              WHERE (l.user_id = ? OR f.user_id = ?)
                AND m.verification_status != 'dismissed'
              ORDER BY m.match_score DESC, m.updated_at DESC
              LIMIT 100
            `)
            .all(viewer.userId, viewer.userId) as MatchRow[]);

    const matches = rows
      .map((row) => hydrateMatch(db, row, viewer))
      .filter((m): m is MatchRecord => m !== null);

    res.json({ matches, aiConfigured: isGeminiConfigured() });
  });

  app.post('/api/matches/run', requireAuth, aiLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const viewer = req.user!;
    const requireGemini = Boolean(req.body && req.body.requireGemini === true);

    const targetItems =
      viewer.role === 'admin'
        ? (db
            .prepare(`SELECT * FROM items WHERE report_type = 'lost' AND status IN ('open', 'matched') ORDER BY created_at DESC LIMIT 12`)
            .all() as ItemRow[])
        : (db
            .prepare(`SELECT * FROM items WHERE user_id = ? AND status IN ('open', 'matched') ORDER BY created_at DESC LIMIT 8`)
            .all(viewer.userId) as ItemRow[]);

    if (targetItems.length === 0) {
      res.json({
        run: {
          method: isGeminiConfigured() ? 'gemini' : 'attribute_rule',
          available: isGeminiConfigured(),
          message: 'You have no open reports to scan. Submit a lost or found report first.',
          evaluatedCandidates: 0,
          matchesSaved: 0,
        },
      });
      return;
    }

    let totalEvaluated = 0;
    let totalSaved = 0;
    let lastRun = {
      method: (isGeminiConfigured() ? 'gemini' : 'attribute_rule') as 'gemini' | 'attribute_rule',
      available: isGeminiConfigured(),
      message: 'Scan completed.',
      evaluatedCandidates: 0,
      matchesSaved: 0,
    };

    try {
      for (const item of targetItems) {
        lastRun = await runMatchingForItem(db, item, uploadsDir, { requireGemini });
        totalEvaluated += lastRun.evaluatedCandidates;
        totalSaved += lastRun.matchesSaved;
        if (requireGemini && !lastRun.available) {
          res.status(503).json({ error: lastRun.message, code: 'AI_NOT_CONFIGURED', run: lastRun });
          return;
        }
      }

      res.json({
        run: {
          ...lastRun,
          evaluatedCandidates: totalEvaluated,
          matchesSaved: totalSaved,
        },
      });
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({ error: 'Match scan encountered an upstream error. Please try again.' });
    }
  });

  app.patch('/api/matches/:id/dismiss', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const match = db.prepare('SELECT * FROM matches WHERE match_id = ?').get(req.params.id) as MatchRow | undefined;
    if (!match) {
      res.status(404).json({ error: 'Match record not found.' });
      return;
    }

    const lost = db.prepare('SELECT user_id FROM items WHERE item_id = ?').get(match.lost_item_id) as { user_id: string } | undefined;
    const found = db.prepare('SELECT user_id FROM items WHERE item_id = ?').get(match.found_item_id) as { user_id: string } | undefined;

    const isParticipant = lost?.user_id === req.user!.userId || found?.user_id === req.user!.userId;
    if (!isParticipant && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'You are not authorized to update this match.' });
      return;
    }
    if (match.verification_status === 'approved') {
      res.status(409).json({ error: 'Approved matches cannot be dismissed.' });
      return;
    }

    db.prepare(`UPDATE matches SET verification_status = 'dismissed', updated_at = ? WHERE match_id = ?`).run(
      new Date().toISOString(),
      match.match_id
    );
    res.json({ ok: true });
  });

  // ------------------------------------------------------------------
  // Confidential ownership verification
  // ------------------------------------------------------------------
  app.post('/api/verifications', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = submitVerificationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const { matchId, answers, additionalProof } = parsed.data;
    const match = db.prepare('SELECT * FROM matches WHERE match_id = ?').get(matchId) as MatchRow | undefined;
    if (!match) {
      res.status(404).json({ error: 'Potential match not found.' });
      return;
    }
    if (match.verification_status === 'approved') {
      res.status(409).json({ error: 'This match has already been approved for recovery.' });
      return;
    }

    const lostItem = db.prepare('SELECT * FROM items WHERE item_id = ?').get(match.lost_item_id) as ItemRow | undefined;
    const foundItem = db.prepare('SELECT * FROM items WHERE item_id = ?').get(match.found_item_id) as ItemRow | undefined;
    if (!lostItem || !foundItem) {
      res.status(404).json({ error: 'Associated reports could not be found.' });
      return;
    }

    // Only the lost-item owner (or an admin) can claim ownership of the matched found item.
    if (lostItem.user_id !== req.user!.userId && req.user!.role !== 'admin') {
      res.status(403).json({
        error: 'Only the person who submitted the linked lost-item report can file an ownership verification claim.',
      });
      return;
    }

    const existingPending = db
      .prepare(`SELECT verification_id FROM verifications WHERE match_id = ? AND claimant_user_id = ? AND status = 'pending_review'`)
      .get(matchId, req.user!.userId);
    if (existingPending) {
      res.status(409).json({
        error: 'Your ownership verification for this match is already pending administrator review.',
      });
      return;
    }

    const questions = safeJsonArray(match.suggested_questions_json);
    if (answers.length !== questions.length) {
      res.status(400).json({ error: `Please answer all ${questions.length} verification questions.` });
      return;
    }

    const verificationId = `ver-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO verifications (
          verification_id, match_id, claimant_user_id, questions_json,
          answers_json, additional_proof, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending_review', ?)
      `).run(
        verificationId,
        matchId,
        req.user!.userId,
        JSON.stringify(questions),
        JSON.stringify(answers),
        additionalProof,
        nowIso
      );

      db.prepare(`
        UPDATE matches
        SET verification_status = 'pending_review', updated_at = ?
        WHERE match_id = ?
      `).run(nowIso, matchId);

      // Notify administrators with deduplication key per verification claim.
      const admins = db
        .prepare(`SELECT user_id FROM users WHERE role = 'admin' AND password_hash IS NOT NULL`)
        .all() as Array<{ user_id: string }>;

      for (const admin of admins) {
        createDeduplicatedNotification(db, {
          userId: admin.user_id,
          type: 'verification_submitted',
          title: 'Ownership claim awaiting review',
          message: `${req.user!.name} submitted confidential verification answers for "${foundItem.item_name}".`,
          linkPage: 'admin',
          referenceId: verificationId,
          dedupeKey: `verification_submitted:${verificationId}`,
        });
      }

      writeAuditLog(
        db,
        req.user!.userId,
        'VERIFICATION_SUBMITTED',
        'verification',
        verificationId,
        `Submitted ownership claim for match ${matchId}.`,
        crypto.randomUUID()
      );
    });

    tx();

    res.status(201).json({
      verification: {
        verificationId,
        matchId,
        claimantUserId: req.user!.userId,
        claimantName: req.user!.name,
        questions,
        answers,
        additionalProof,
        status: 'pending_review',
        reviewerId: null,
        reviewerNotes: null,
        createdAt: nowIso,
        reviewedAt: null,
      },
    });
  });

  app.get('/api/verifications/mine', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT v.*, u.name as claimant_name, r.name as reviewer_name
        FROM verifications v
        INNER JOIN users u ON u.user_id = v.claimant_user_id
        LEFT JOIN users r ON r.user_id = v.reviewer_id
        WHERE v.claimant_user_id = ?
        ORDER BY v.created_at DESC
      `)
      .all(req.user!.userId) as Array<Record<string, unknown>>;

    const verifications: VerificationRecord[] = rows.map((row) => {
      const matchRow = db.prepare('SELECT * FROM matches WHERE match_id = ?').get(row.match_id) as MatchRow | undefined;
      return {
        verificationId: String(row.verification_id),
        matchId: String(row.match_id),
        claimantUserId: String(row.claimant_user_id),
        claimantName: String(row.claimant_name),
        questions: safeJsonArray(String(row.questions_json)),
        answers: safeJsonArray(String(row.answers_json)),
        additionalProof: String(row.additional_proof ?? ''),
        status: row.status as 'pending_review' | 'approved' | 'rejected',
        reviewerId: row.reviewer_id ? String(row.reviewer_id) : null,
        reviewerName: row.reviewer_name ? String(row.reviewer_name) : null,
        reviewerNotes: row.reviewer_notes ? String(row.reviewer_notes) : null,
        createdAt: String(row.created_at),
        reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
        match: matchRow ? hydrateMatch(db, matchRow, req.user!) ?? undefined : undefined,
      };
    });

    res.json({ verifications });
  });

  // Strictly enforces confidentiality: only claimant or administrator may view answers.
  app.get('/api/verifications/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const row = db
      .prepare(`
        SELECT v.*, u.name as claimant_name, u.email as claimant_email, r.name as reviewer_name
        FROM verifications v
        INNER JOIN users u ON u.user_id = v.claimant_user_id
        LEFT JOIN users r ON r.user_id = v.reviewer_id
        WHERE v.verification_id = ?
      `)
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Verification record not found.' });
      return;
    }

    if (row.claimant_user_id !== req.user!.userId && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Confidential verification answers cannot be accessed by other users.' });
      return;
    }

    const matchRow = db.prepare('SELECT * FROM matches WHERE match_id = ?').get(row.match_id) as MatchRow | undefined;
    res.json({
      verification: {
        verificationId: String(row.verification_id),
        matchId: String(row.match_id),
        claimantUserId: String(row.claimant_user_id),
        claimantName: String(row.claimant_name),
        claimantEmail: req.user!.role === 'admin' ? String(row.claimant_email) : undefined,
        questions: safeJsonArray(String(row.questions_json)),
        answers: safeJsonArray(String(row.answers_json)),
        additionalProof: String(row.additional_proof ?? ''),
        status: row.status,
        reviewerId: row.reviewer_id ? String(row.reviewer_id) : null,
        reviewerName: row.reviewer_name ? String(row.reviewer_name) : null,
        reviewerNotes: row.reviewer_notes ? String(row.reviewer_notes) : null,
        createdAt: String(row.created_at),
        reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
        match: matchRow ? hydrateMatch(db, matchRow, req.user!) ?? undefined : undefined,
      },
    });
  });

  // ------------------------------------------------------------------
  // User notifications (strictly scoped & deduplicated)
  // ------------------------------------------------------------------
  app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT *
        FROM notifications
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 40
      `)
      .all(req.user!.userId) as Array<Record<string, unknown>>;

    const notifications: NotificationRecord[] = rows.map((row) => ({
      notificationId: String(row.notification_id),
      userId: String(row.user_id),
      type: row.type as NotificationRecord['type'],
      title: String(row.title),
      message: String(row.message),
      linkPage: row.link_page as NotificationRecord['linkPage'],
      referenceId: row.reference_id ? String(row.reference_id) : null,
      isRead: Boolean(row.is_read),
      createdAt: String(row.created_at),
    }));

    const unreadCount = notifications.filter((n) => !n.isRead).length;
    res.json({ notifications, unreadCount });
  });

  app.patch('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.userId);
    res.json({ ok: true });
  });

  app.patch('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const result = db
      .prepare('UPDATE notifications SET is_read = 1 WHERE notification_id = ? AND user_id = ?')
      .run(req.params.id, req.user!.userId);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // ------------------------------------------------------------------
  // Administrator console & recovery approval endpoints (RBAC gated)
  // ------------------------------------------------------------------
  app.get('/api/admin/overview', requireAuth, requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
    const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users WHERE password_hash IS NOT NULL').get() as { c: number }).c;
    const totalReports = (db.prepare('SELECT COUNT(*) as c FROM items').get() as { c: number }).c;
    const openReports = (db.prepare(`SELECT COUNT(*) as c FROM items WHERE status IN ('open', 'matched')`).get() as { c: number }).c;
    const pendingVerifications = (db.prepare(`SELECT COUNT(*) as c FROM verifications WHERE status = 'pending_review'`).get() as { c: number }).c;
    const recoveredItems = (db.prepare(`SELECT COUNT(*) as c FROM items WHERE status = 'recovered'`).get() as { c: number }).c;

    res.json({
      stats: {
        totalUsers,
        totalReports,
        openReports,
        pendingVerifications,
        recoveredItems,
      },
      aiConfigured: isGeminiConfigured(),
    });
  });

  app.get('/api/admin/verifications', requireAuth, requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT v.*, u.name as claimant_name, u.email as claimant_email, r.name as reviewer_name
        FROM verifications v
        INNER JOIN users u ON u.user_id = v.claimant_user_id
        LEFT JOIN users r ON r.user_id = v.reviewer_id
        ORDER BY CASE WHEN v.status = 'pending_review' THEN 0 ELSE 1 END, v.created_at DESC
        LIMIT 100
      `)
      .all() as Array<Record<string, unknown>>;

    const verifications: VerificationRecord[] = rows.map((row) => {
      const matchRow = db.prepare('SELECT * FROM matches WHERE match_id = ?').get(row.match_id) as MatchRow | undefined;
      return {
        verificationId: String(row.verification_id),
        matchId: String(row.match_id),
        claimantUserId: String(row.claimant_user_id),
        claimantName: String(row.claimant_name),
        claimantEmail: String(row.claimant_email),
        questions: safeJsonArray(String(row.questions_json)),
        answers: safeJsonArray(String(row.answers_json)),
        additionalProof: String(row.additional_proof ?? ''),
        status: row.status as 'pending_review' | 'approved' | 'rejected',
        reviewerId: row.reviewer_id ? String(row.reviewer_id) : null,
        reviewerName: row.reviewer_name ? String(row.reviewer_name) : null,
        reviewerNotes: row.reviewer_notes ? String(row.reviewer_notes) : null,
        createdAt: String(row.created_at),
        reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
        match: matchRow ? hydrateMatch(db, matchRow, req.user!) ?? undefined : undefined,
      };
    });

    res.json({ verifications });
  });

  app.post('/api/admin/recoveries/approve', requireAuth, requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const parsed = approveRecoverySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const { verificationId, handoverLocation, reviewerNotes, markRecoveredImmediately } = parsed.data;
    const verification = db
      .prepare('SELECT * FROM verifications WHERE verification_id = ?')
      .get(verificationId) as Record<string, unknown> | undefined;

    if (!verification) {
      res.status(404).json({ error: 'Verification request not found.' });
      return;
    }
    if (verification.status !== 'pending_review') {
      res.status(409).json({ error: 'This verification request has already been reviewed.' });
      return;
    }

    const match = db.prepare('SELECT * FROM matches WHERE match_id = ?').get(verification.match_id) as MatchRow | undefined;
    if (!match) {
      res.status(404).json({ error: 'Associated match not found.' });
      return;
    }

    const foundItem = db.prepare('SELECT * FROM items WHERE item_id = ?').get(match.found_item_id) as ItemRow | undefined;
    const recoveryId = `rec-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    const recoveryStatus = markRecoveredImmediately ? 'recovered' : 'approved_for_pickup';

    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE verifications
        SET status = 'approved',
            reviewer_id = ?,
            reviewer_notes = ?,
            reviewed_at = ?
        WHERE verification_id = ?
      `).run(req.user!.userId, reviewerNotes || 'Ownership verified against desk record.', nowIso, verificationId);

      db.prepare(`
        UPDATE matches
        SET verification_status = 'approved', updated_at = ?
        WHERE match_id = ?
      `).run(nowIso, match.match_id);

      // Dismiss competing pending verifications for the same match cleanly.
      db.prepare(`
        UPDATE verifications
        SET status = 'rejected',
            reviewer_id = ?,
            reviewer_notes = 'Closed after another verified claim was approved.',
            reviewed_at = ?
        WHERE match_id = ? AND verification_id != ? AND status = 'pending_review'
      `).run(req.user!.userId, nowIso, match.match_id, verificationId);

      if (markRecoveredImmediately) {
        db.prepare(`UPDATE items SET status = 'recovered' WHERE item_id IN (?, ?)`).run(
          match.lost_item_id,
          match.found_item_id
        );
      }

      db.prepare(`
        INSERT INTO recoveries (
          recovery_id, match_id, approved_by, recovery_status,
          handover_location, handover_notes, recovered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        recoveryId,
        match.match_id,
        req.user!.userId,
        recoveryStatus,
        handoverLocation,
        reviewerNotes || 'Approved after confidential ownership verification.',
        nowIso
      );

      createDeduplicatedNotification(db, {
        userId: String(verification.claimant_user_id),
        type: markRecoveredImmediately ? 'item_recovered' : 'verification_approved',
        title: markRecoveredImmediately ? 'Recovery completed' : 'Ownership verified — ready for pickup',
        message: markRecoveredImmediately
          ? `Your recovery for "${foundItem?.item_name ?? 'item'}" has been approved and marked recovered at ${handoverLocation}.`
          : `Your verification for "${foundItem?.item_name ?? 'item'}" was approved. Bring your ID to ${handoverLocation} to collect it.`,
        linkPage: 'verify',
        referenceId: match.match_id,
        dedupeKey: `recovery_approved:${recoveryId}`,
      });

      writeAuditLog(
        db,
        req.user!.userId,
        'RECOVERY_APPROVED',
        'recovery',
        recoveryId,
        `Approved ownership claim ${verificationId} (${recoveryStatus}) at ${handoverLocation}.`,
        crypto.randomUUID()
      );
    });

    tx();

    res.status(201).json({
      recovery: {
        recoveryId,
        matchId: match.match_id,
        approvedBy: req.user!.userId,
        approvedByName: req.user!.name,
        recoveryStatus,
        handoverLocation,
        handoverNotes: reviewerNotes || 'Approved after confidential ownership verification.',
        recoveredAt: nowIso,
      },
    });
  });

  app.post('/api/admin/recoveries/reject', requireAuth, requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const parsed = rejectRecoverySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const { verificationId, reviewerNotes } = parsed.data;
    const verification = db
      .prepare('SELECT * FROM verifications WHERE verification_id = ?')
      .get(verificationId) as Record<string, unknown> | undefined;

    if (!verification) {
      res.status(404).json({ error: 'Verification request not found.' });
      return;
    }
    if (verification.status !== 'pending_review') {
      res.status(409).json({ error: 'This verification request has already been reviewed.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE verifications
        SET status = 'rejected',
            reviewer_id = ?,
            reviewer_notes = ?,
            reviewed_at = ?
        WHERE verification_id = ?
      `).run(req.user!.userId, reviewerNotes, nowIso, verificationId);

      db.prepare(`UPDATE matches SET verification_status = 'rejected', updated_at = ? WHERE match_id = ?`).run(
        nowIso,
        verification.match_id
      );

      createDeduplicatedNotification(db, {
        userId: String(verification.claimant_user_id),
        type: 'verification_rejected',
        title: 'Verification could not be confirmed',
        message: `An administrator reviewed your claim and left feedback: "${reviewerNotes}"`,
        linkPage: 'verify',
        referenceId: String(verification.match_id),
        dedupeKey: `verification_rejected:${verificationId}`,
      });

      writeAuditLog(
        db,
        req.user!.userId,
        'VERIFICATION_REJECTED',
        'verification',
        verificationId,
        `Rejected verification claim ${verificationId}.`,
        crypto.randomUUID()
      );
    });

    tx();
    res.json({ ok: true });
  });

  app.get('/api/admin/recoveries', requireAuth, requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT r.*, u.name as approved_by_name,
               l.item_name as lost_item_name,
               f.item_name as found_item_name,
               lu.name as claimant_name
        FROM recoveries r
        INNER JOIN users u ON u.user_id = r.approved_by
        INNER JOIN matches m ON m.match_id = r.match_id
        INNER JOIN items l ON l.item_id = m.lost_item_id
        INNER JOIN items f ON f.item_id = m.found_item_id
        INNER JOIN users lu ON lu.user_id = l.user_id
        ORDER BY r.recovered_at DESC
        LIMIT 100
      `)
      .all() as Array<Record<string, unknown>>;

    const recoveries: RecoveryRecord[] = rows.map((row) => ({
      recoveryId: String(row.recovery_id),
      matchId: String(row.match_id),
      approvedBy: String(row.approved_by),
      approvedByName: String(row.approved_by_name),
      recoveryStatus: row.recovery_status as RecoveryRecord['recoveryStatus'],
      handoverLocation: String(row.handover_location),
      handoverNotes: String(row.handover_notes),
      recoveredAt: String(row.recovered_at),
      lostItemName: String(row.lost_item_name),
      foundItemName: String(row.found_item_name),
      claimantName: String(row.claimant_name),
    }));

    res.json({ recoveries });
  });

  app.patch('/api/admin/recoveries/:id/complete', requireAuth, requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const rec = db.prepare('SELECT * FROM recoveries WHERE recovery_id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!rec) {
      res.status(404).json({ error: 'Recovery record not found.' });
      return;
    }

    const match = db.prepare('SELECT * FROM matches WHERE match_id = ?').get(rec.match_id) as MatchRow | undefined;
    const nowIso = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(`UPDATE recoveries SET recovery_status = 'recovered', recovered_at = ? WHERE recovery_id = ?`).run(
        nowIso,
        rec.recovery_id
      );
      if (match) {
        db.prepare(`UPDATE items SET status = 'recovered' WHERE item_id IN (?, ?)`).run(
          match.lost_item_id,
          match.found_item_id
        );
      }
      writeAuditLog(
        db,
        req.user!.userId,
        'RECOVERY_COMPLETED',
        'recovery',
        String(rec.recovery_id),
        'Marked approved pickup as handed over and recovered.',
        crypto.randomUUID()
      );
    });

    tx();
    res.json({ ok: true });
  });

  app.get('/api/admin/users', requireAuth, requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare('SELECT user_id, name, email, password_hash, role, created_at FROM users ORDER BY created_at DESC LIMIT 200')
      .all() as UserRow[];
    res.json({ users: rows.map(toPublicUser) });
  });

  app.patch('/api/admin/users/:id/role', requireAuth, requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const parsed = updateRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const target = db.prepare('SELECT * FROM users WHERE user_id = ?').get(req.params.id) as UserRow | undefined;
    if (!target || !target.password_hash) {
      res.status(404).json({ error: 'Active user account not found.' });
      return;
    }

    if (target.role === 'admin' && parsed.data.role === 'student') {
      const adminCount = (
        db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND password_hash IS NOT NULL`).get() as { c: number }
      ).c;
      if (adminCount <= 1) {
        res.status(409).json({ error: 'At least one active administrator account must remain.' });
        return;
      }
    }

    db.prepare('UPDATE users SET role = ? WHERE user_id = ?').run(parsed.data.role, target.user_id);
    writeAuditLog(
      db,
      req.user!.userId,
      'USER_ROLE_UPDATED',
      'user',
      target.user_id,
      `Changed role for ${target.email} from ${target.role} to ${parsed.data.role}.`,
      crypto.randomUUID()
    );
    res.json({ user: toPublicUser({ ...target, role: parsed.data.role }) });
  });

  app.get('/api/admin/audit', requireAuth, requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT a.*, COALESCE(u.name, 'System') as actor_name
        FROM audit_logs a
        LEFT JOIN users u ON u.user_id = a.actor_user_id
        ORDER BY a.created_at DESC
        LIMIT 80
      `)
      .all() as Array<Record<string, unknown>>;

    const logs: AuditLogRecord[] = rows.map((row) => ({
      auditId: String(row.audit_id),
      actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
      actorName: String(row.actor_name),
      action: String(row.action),
      entityType: String(row.entity_type),
      entityId: String(row.entity_id),
      summary: String(row.summary),
      createdAt: String(row.created_at),
    }));

    res.json({ logs });
  });

  // Safe unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global safe error handler — never echoes stack traces to callers
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (typeof err === 'object' && err !== null && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large. Images must be 5 MB or smaller.' });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  return { app, db, uploadsDir };
}
