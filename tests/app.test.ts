import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type Database from 'better-sqlite3';
import { createApp } from '../server/app.ts';
import { scoreCandidatePairDeterministic } from '../server/matching.ts';
import { decodeAndValidateImageDataUrl } from '../server/uploads.ts';
import { isSafeImageUrl } from '../shared/types.ts';
import { geminiImageAnalysisSchema, geminiMatchScoreSchema, redactSensitiveText } from '../shared/validation.ts';

// Minimal valid 1x1 PNG buffer with proper 8-byte PNG magic header
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BASE64}`;

interface JsonResult {
  status: number;
  headers: Headers;
  body: Record<string, any>;
}

async function apiFetch(
  baseUrl: string,
  route: string,
  options?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }
): Promise<JsonResult> {
  const headers: Record<string, string> = { ...(options?.headers ?? {}) };
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${route}`, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let body: Record<string, any> = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  return { status: res.status, headers: res.headers, body };
}

describe('Unit tests: validation, privacy redaction, upload magic bytes, and matching rules', () => {
  it('redacts emails, phone numbers, and serial/ID strings from public descriptions', () => {
    const raw =
      'Call me at +1 (555) 234-5678 or student@example.edu. ID: STU99887766 Card 4111 2222 3333 4444';
    const clean = redactSensitiveText(raw);
    assert.ok(!clean.includes('student@example.edu'));
    assert.ok(!clean.includes('555'));
    assert.ok(!clean.includes('STU99887766'));
    assert.ok(!clean.includes('4111'));
  });

  it('allows only verified local image URLs and rejects javascript:, data:, and traversal paths', () => {
    assert.equal(isSafeImageUrl('/src/assets/images/item_wallet_1796894722974.jpg'), true);
    assert.equal(isSafeImageUrl('/api/uploads/550e8400-e29b-41d4-a716-446655440000.png'), true);
    assert.equal(isSafeImageUrl('javascript:alert(1)'), false);
    assert.equal(isSafeImageUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeImageUrl('https://evil.example/tracker.png'), false);
    assert.equal(isSafeImageUrl('/api/uploads/../../server.ts'), false);
  });

  it('verifies binary PNG magic bytes and rejects spoofed or SVG uploads', () => {
    const valid = decodeAndValidateImageDataUrl(VALID_PNG_DATA_URL);
    assert.equal(valid.mimeType, 'image/png');
    assert.equal(valid.ext, 'png');

    const spoofedJpeg = `data:image/jpeg;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
    assert.throws(() => decodeAndValidateImageDataUrl(spoofedJpeg));

    const svgPayload = `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`;
    assert.throws(() => decodeAndValidateImageDataUrl(svgPayload));
  });

  it('validates structured Gemini response contracts with Zod', () => {
    const analysisOk = geminiImageAnalysisSchema.safeParse({
      category: 'Electronics',
      primaryColor: 'Black',
      secondaryColors: ['Silver'],
      characteristics: ['over-ear cushions', 'matte finish'],
      suggestedTitle: 'Matte Black Headphones',
      publicDescription: 'Over-ear wireless headphones with brushed silver metal sliders.',
      privacyWarnings: [],
    });
    assert.equal(analysisOk.success, true);

    const scoreInvalid = geminiMatchScoreSchema.safeParse({
      matchScore: 140,
      matchReasons: ['Too high'],
      suggestedQuestions: ['One?'],
    });
    assert.equal(scoreInvalid.success, false);
  });

  it('scores aligned lost and found records higher than unrelated records', () => {
    const base = {
      item_id: 'l1',
      report_type: 'lost' as const,
      item_name: 'Cobalt Blue Steel Water Bottle',
      description: 'Matte cobalt blue insulated steel bottle with black loop lid.',
      private_details: '',
      ai_characteristics_json: '["matte","loop lid"]',
      image_url: null,
      category: 'Bottles & Containers',
      color: 'Blue',
      location: 'North Courtyard Bench Area',
      timestamp: '2026-12-09T10:00:00.000Z',
      user_id: 'u1',
      status: 'open' as const,
      created_at: '2026-12-09T10:05:00.000Z',
    };

    const matchingFound = {
      ...base,
      item_id: 'f1',
      report_type: 'found' as const,
      timestamp: '2026-12-09T11:00:00.000Z',
    };

    const unrelatedFound = {
      ...base,
      item_id: 'f2',
      report_type: 'found' as const,
      item_name: 'Red Wool Scarf',
      description: 'Knitted crimson winter scarf.',
      category: 'Clothing',
      color: 'Red',
      location: 'Recreation & Athletics Center',
      timestamp: '2026-12-01T11:00:00.000Z',
    };

    const high = scoreCandidatePairDeterministic(base, matchingFound);
    const low = scoreCandidatePairDeterministic(base, unrelatedFound);
    assert.ok(high.matchScore >= 80, `Expected high score >= 80, got ${high.matchScore}`);
    assert.ok(low.matchScore < 30, `Expected low score < 30, got ${low.matchScore}`);
  });
});

describe('Integration tests: end-to-end API, auth, RBAC, uploads, matching, verification, recovery & notifications', () => {
  let server: http.Server;
  let baseUrl: string;
  let db: Database.Database;
  let tempDir: string;
  let savedGeminiKey: string | undefined;
  let savedAdminPasscode: string | undefined;

  let ownerToken = '';
  let finderToken = '';
  let bystanderToken = '';
  let adminToken = '';
  let foundItemId = '';
  let lostItemId = '';
  let matchId = '';
  let verificationId = '';

  before(async () => {
    savedGeminiKey = process.env.GEMINI_API_KEY;
    savedAdminPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE;
    delete process.env.GEMINI_API_KEY;
    delete process.env.ADMIN_BOOTSTRAP_PASSCODE;

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-detective-test-'));
    const created = createApp({
      dbPath: ':memory:',
      uploadsDir: path.join(tempDir, 'uploads'),
      seedDemoCatalog: false,
      disableRateLimit: true,
    });
    db = created.db;

    await new Promise<void>((resolve) => {
      server = created.app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (savedGeminiKey !== undefined) process.env.GEMINI_API_KEY = savedGeminiKey;
    if (savedAdminPasscode !== undefined) process.env.ADMIN_BOOTSTRAP_PASSCODE = savedAdminPasscode;
  });

  it('1. Registers users strictly as student role and rejects duplicates', async () => {
    const ownerRes = await apiFetch(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Aarav Patel',
        email: 'aarav@campus.edu',
        password: 'StrongPassword123!',
        role: 'admin', // Must be ignored server-side
      },
    });
    assert.equal(ownerRes.status, 201);
    assert.equal(ownerRes.body.user.role, 'student');
    ownerToken = ownerRes.body.token;

    const dupRes = await apiFetch(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Duplicate', email: 'aarav@campus.edu', password: 'StrongPassword123!' },
    });
    assert.equal(dupRes.status, 409);

    const finderRes = await apiFetch(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Meera Iyer', email: 'meera@campus.edu', password: 'StrongPassword123!' },
    });
    assert.equal(finderRes.status, 201);
    finderToken = finderRes.body.token;

    const bystanderRes = await apiFetch(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Dev Verma', email: 'dev@campus.edu', password: 'StrongPassword123!' },
    });
    assert.equal(bystanderRes.status, 201);
    bystanderToken = bystanderRes.body.token;
  });

  it('2. Supports login, rejects bad passwords, and revokes bearer tokens on logout', async () => {
    const bad = await apiFetch(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'aarav@campus.edu', password: 'WrongPassword!' },
    });
    assert.equal(bad.status, 401);

    const good = await apiFetch(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'aarav@campus.edu', password: 'StrongPassword123!' },
    });
    assert.equal(good.status, 200);
    const tempToken = good.body.token as string;

    const logout = await apiFetch(baseUrl, '/api/auth/logout', { method: 'POST', token: tempToken });
    assert.equal(logout.status, 200);

    const afterLogout = await apiFetch(baseUrl, '/api/auth/me', { token: tempToken });
    assert.equal(afterLogout.status, 401);
  });

  it('3. Uploads valid PNG image safely and blocks spoofed files and traversal', async () => {
    const unauth = await apiFetch(baseUrl, '/api/uploads', {
      method: 'POST',
      body: { dataUrl: VALID_PNG_DATA_URL },
    });
    assert.equal(unauth.status, 401);

    const uploaded = await apiFetch(baseUrl, '/api/uploads', {
      method: 'POST',
      token: finderToken,
      body: { dataUrl: VALID_PNG_DATA_URL },
    });
    assert.equal(uploaded.status, 201);
    assert.ok(isSafeImageUrl(uploaded.body.imageUrl));

    const fileRes = await fetch(`${baseUrl}${uploaded.body.imageUrl}`);
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers.get('x-content-type-options'), 'nosniff');

    const spoofed = await apiFetch(baseUrl, '/api/uploads', {
      method: 'POST',
      token: finderToken,
      body: { dataUrl: 'data:image/png;base64,PGh0bWw+bm90IGEgcG5nPC9odG1sPg==' },
    });
    assert.equal(spoofed.status, 400);

    const traversal = await fetch(`${baseUrl}/api/uploads/..%2F..%2Fpackage.json`);
    assert.equal(traversal.status, 404);

    // 4. Found-item submission using verified upload URL
    const foundRes = await apiFetch(baseUrl, '/api/items', {
      method: 'POST',
      token: finderToken,
      body: {
        reportType: 'found',
        itemName: 'Dark Brown Leather Bifold Wallet',
        category: 'Wallets & Purses',
        color: 'Brown',
        location: 'Student Union Atrium',
        timestamp: '2026-12-09T13:15:00.000Z',
        description:
          'Found near the south seating bench. Contact finder@example.com or 555-321-9876 to inquire.',
        privateDetails: 'Contains a brass guitar pick and West Gate metro card.',
        aiCharacteristics: ['pebbled leather', 'bifold', 'stitched edge'],
        imageUrl: uploaded.body.imageUrl,
      },
    });
    assert.equal(foundRes.status, 201);
    foundItemId = foundRes.body.item.itemId;
    // Ensure public description redacted contact PII
    assert.ok(!foundRes.body.item.description.includes('finder@example.com'));
    assert.ok(!foundRes.body.item.description.includes('555-321-9876'));
  });

  it('4. Reports honest 503 for Gemini AI image analysis when GEMINI_API_KEY is unset (no fabricated AI)', async () => {
    const aiUnauth = await apiFetch(baseUrl, '/api/ai/analyze-image', {
      method: 'POST',
      body: { dataUrl: VALID_PNG_DATA_URL },
    });
    assert.equal(aiUnauth.status, 401);

    const aiRes = await apiFetch(baseUrl, '/api/ai/analyze-image', {
      method: 'POST',
      token: ownerToken,
      body: { dataUrl: VALID_PNG_DATA_URL },
    });
    assert.equal(aiRes.status, 503);
    assert.equal(aiRes.body.code, 'AI_NOT_CONFIGURED');
  });

  it('5. Submits lost item, redacts private details in public listing, creates match, and deduplicates notifications', async () => {
    // Public view must NEVER return finder's privateDetails
    const publicCheck = await apiFetch(baseUrl, `/api/items/${foundItemId}`);
    assert.equal(publicCheck.status, 200);
    assert.equal(publicCheck.body.item.privateDetails, null);

    const lostRes = await apiFetch(baseUrl, '/api/items', {
      method: 'POST',
      token: ownerToken,
      body: {
        reportType: 'lost',
        itemName: 'Brown Leather Bifold Wallet',
        category: 'Wallets & Purses',
        color: 'Brown',
        location: 'Student Union Atrium',
        timestamp: '2026-12-09T12:40:00.000Z',
        description: 'Misplaced my pebbled brown leather bifold wallet near atrium benches.',
        privateDetails: 'Brass guitar pick inside coin sleeve and West Gate metro pass.',
        aiCharacteristics: ['pebbled leather', 'bifold'],
        imageUrl: null,
      },
    });
    assert.equal(lostRes.status, 201);
    lostItemId = lostRes.body.item.itemId;
    assert.equal(lostRes.body.matchRun.matchesSaved, 1);
    assert.equal(lostRes.body.matchRun.method, 'attribute_rule');

    const matchesRes = await apiFetch(baseUrl, '/api/matches', { token: ownerToken });
    assert.equal(matchesRes.status, 200);
    assert.equal(matchesRes.body.matches.length, 1);
    matchId = matchesRes.body.matches[0].matchId;
    assert.ok(matchesRes.body.matches[0].matchScore >= 75);
    assert.equal(matchesRes.body.matches[0].foundItem.privateDetails, null);

    // Notifications created once; re-scanning must not duplicate notifications
    const notifBefore = await apiFetch(baseUrl, '/api/notifications', { token: ownerToken });
    assert.equal(notifBefore.body.unreadCount, 1);

    await apiFetch(baseUrl, '/api/matches/run', {
      method: 'POST',
      token: ownerToken,
      body: { requireGemini: false },
    });

    const notifAfter = await apiFetch(baseUrl, '/api/notifications', { token: ownerToken });
    assert.equal(notifAfter.body.unreadCount, 1);

    // Mark notification read
    const notifId = notifAfter.body.notifications[0].notificationId;
    const otherMark = await apiFetch(baseUrl, `/api/notifications/${notifId}/read`, {
      method: 'PATCH',
      token: bystanderToken,
    });
    assert.equal(otherMark.status, 404);

    const ownerMark = await apiFetch(baseUrl, `/api/notifications/${notifId}/read`, {
      method: 'PATCH',
      token: ownerToken,
    });
    assert.equal(ownerMark.status, 200);
  });

  it('6. Enforces confidential ownership verification & blocks unauthorized claims or reads', async () => {
    // Bystander cannot claim another student's match
    const bystanderClaim = await apiFetch(baseUrl, '/api/verifications', {
      method: 'POST',
      token: bystanderToken,
      body: { matchId, answers: ['Guess 1', 'Guess 2', 'Guess 3'], additionalProof: '' },
    });
    assert.equal(bystanderClaim.status, 403);

    // Owner submits confidential answers
    const claimRes = await apiFetch(baseUrl, '/api/verifications', {
      method: 'POST',
      token: ownerToken,
      body: {
        matchId,
        answers: [
          'West Gate metro card and a brass guitar pick in coin pocket',
          'Six card slots with light wear on spine',
          'Subtle blind-stamped crest inside left panel',
        ],
        additionalProof: 'Can show matching metro app recharge receipt.',
      },
    });
    assert.equal(claimRes.status, 201);
    verificationId = claimRes.body.verification.verificationId;

    // Finder & bystander cannot read owner's confidential verification answers
    const finderRead = await apiFetch(baseUrl, `/api/verifications/${verificationId}`, {
      token: finderToken,
    });
    assert.equal(finderRead.status, 403);

    const bystanderRead = await apiFetch(baseUrl, `/api/verifications/${verificationId}`, {
      token: bystanderToken,
    });
    assert.equal(bystanderRead.status, 403);

    // Student cannot edit/delete another user's item or self-mark item recovered
    const crossEdit = await apiFetch(baseUrl, `/api/items/${foundItemId}`, {
      method: 'PATCH',
      token: bystanderToken,
      body: { itemName: 'Hijacked' },
    });
    assert.equal(crossEdit.status, 403);

    const selfRecover = await apiFetch(baseUrl, `/api/items/${lostItemId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { status: 'recovered' },
    });
    assert.equal(selfRecover.status, 403);

    const crossDelete = await apiFetch(baseUrl, `/api/items/${foundItemId}`, {
      method: 'DELETE',
      token: bystanderToken,
    });
    assert.equal(crossDelete.status, 403);
  });

  it('7. Enforces one-time admin bootstrap, blocks student admin access, and completes approved recovery', async () => {
    const studentAdminAttempt = await apiFetch(baseUrl, '/api/admin/overview', {
      token: ownerToken,
    });
    assert.equal(studentAdminAttempt.status, 403);

    // Claim initial administrator account once
    const claim1 = await apiFetch(baseUrl, '/api/auth/claim-admin', {
      method: 'POST',
      body: {
        name: 'Desk Coordinator',
        email: 'admin@campus.edu',
        password: 'AdminSecurePassword123!',
      },
    });
    assert.equal(claim1.status, 201);
    assert.equal(claim1.body.user.role, 'admin');
    adminToken = claim1.body.token;

    // Second unauthenticated admin bootstrap attempt must be locked
    const claim2 = await apiFetch(baseUrl, '/api/auth/claim-admin', {
      method: 'POST',
      body: {
        name: 'Intruder Admin',
        email: 'intruder@campus.edu',
        password: 'IntruderPassword123!',
      },
    });
    assert.equal(claim2.status, 403);

    // Admin sees confidential answers and BOTH withheld privateDetails
    const queue = await apiFetch(baseUrl, '/api/admin/verifications', { token: adminToken });
    assert.equal(queue.status, 200);
    assert.equal(queue.body.verifications.length, 1);
    assert.ok(queue.body.verifications[0].match.foundItem.privateDetails.includes('guitar pick'));

    // Admin approves recovery
    const approve = await apiFetch(baseUrl, '/api/admin/recoveries/approve', {
      method: 'POST',
      token: adminToken,
      body: {
        verificationId,
        handoverLocation: 'Student Services Recovery Desk',
        reviewerNotes: 'Verified brass guitar pick and metro transit card in person.',
        markRecoveredImmediately: true,
      },
    });
    assert.equal(approve.status, 201);
    assert.equal(approve.body.recovery.recoveryStatus, 'recovered');

    // Verify both items are now marked recovered and recovery ledger + audit log are recorded
    const lostAfter = await apiFetch(baseUrl, `/api/items/${lostItemId}`, { token: ownerToken });
    const foundAfter = await apiFetch(baseUrl, `/api/items/${foundItemId}`, { token: finderToken });
    assert.equal(lostAfter.body.item.status, 'recovered');
    assert.equal(foundAfter.body.item.status, 'recovered');

    const audit = await apiFetch(baseUrl, '/api/admin/audit', { token: adminToken });
    assert.equal(audit.status, 200);
    assert.ok(audit.body.logs.some((l: any) => l.action === 'RECOVERY_APPROVED'));

    // Cross-origin request from untrusted Origin is rejected
    const badOrigin = await apiFetch(baseUrl, '/api/stats/public', {
      headers: { Origin: 'https://untrusted.example' },
    });
    assert.equal(badOrigin.status, 403);
  });
});
