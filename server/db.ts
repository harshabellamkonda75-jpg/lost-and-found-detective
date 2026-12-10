import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export interface UserRow {
  user_id: string;
  name: string;
  email: string;
  password_hash: string | null;
  role: 'student' | 'admin';
  created_at: string;
}

export interface ItemRow {
  item_id: string;
  report_type: 'lost' | 'found';
  item_name: string;
  description: string;
  private_details: string;
  ai_characteristics_json: string;
  image_url: string | null;
  category: string;
  color: string;
  location: string;
  timestamp: string;
  user_id: string;
  reporter_name?: string;
  status: 'open' | 'matched' | 'recovered' | 'closed';
  created_at: string;
}

export interface MatchRow {
  match_id: string;
  lost_item_id: string;
  found_item_id: string;
  match_score: number;
  scoring_method: 'gemini' | 'attribute_rule';
  match_reasons_json: string;
  suggested_questions_json: string;
  verification_status: 'unverified' | 'pending_review' | 'approved' | 'rejected' | 'dismissed';
  created_at: string;
  updated_at: string;
}

export function initDatabase(dbPath: string, options?: { seedDemoCatalog?: boolean }): Database.Database {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      role TEXT NOT NULL CHECK (role IN ('student', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS items (
      item_id TEXT PRIMARY KEY,
      report_type TEXT NOT NULL CHECK (report_type IN ('lost', 'found')),
      item_name TEXT NOT NULL,
      description TEXT NOT NULL,
      private_details TEXT NOT NULL DEFAULT '',
      ai_characteristics_json TEXT NOT NULL DEFAULT '[]',
      image_url TEXT,
      category TEXT NOT NULL,
      color TEXT NOT NULL,
      location TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'matched', 'recovered', 'closed')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS matches (
      match_id TEXT PRIMARY KEY,
      lost_item_id TEXT NOT NULL,
      found_item_id TEXT NOT NULL,
      match_score INTEGER NOT NULL CHECK (match_score >= 0 AND match_score <= 100),
      scoring_method TEXT NOT NULL CHECK (scoring_method IN ('gemini', 'attribute_rule')),
      match_reasons_json TEXT NOT NULL DEFAULT '[]',
      suggested_questions_json TEXT NOT NULL DEFAULT '[]',
      verification_status TEXT NOT NULL CHECK (
        verification_status IN ('unverified', 'pending_review', 'approved', 'rejected', 'dismissed')
      ),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (lost_item_id, found_item_id),
      FOREIGN KEY (lost_item_id) REFERENCES items(item_id) ON DELETE CASCADE,
      FOREIGN KEY (found_item_id) REFERENCES items(item_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS verifications (
      verification_id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      claimant_user_id TEXT NOT NULL,
      questions_json TEXT NOT NULL,
      answers_json TEXT NOT NULL,
      additional_proof TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('pending_review', 'approved', 'rejected')),
      reviewer_id TEXT,
      reviewer_notes TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      FOREIGN KEY (match_id) REFERENCES matches(match_id) ON DELETE CASCADE,
      FOREIGN KEY (claimant_user_id) REFERENCES users(user_id) ON DELETE CASCADE,
      FOREIGN KEY (reviewer_id) REFERENCES users(user_id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS recoveries (
      recovery_id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      approved_by TEXT NOT NULL,
      recovery_status TEXT NOT NULL CHECK (
        recovery_status IN ('approved_for_pickup', 'recovered', 'rejected')
      ),
      handover_location TEXT NOT NULL,
      handover_notes TEXT NOT NULL DEFAULT '',
      recovered_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(match_id) ON DELETE CASCADE,
      FOREIGN KEY (approved_by) REFERENCES users(user_id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      notification_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL CHECK (
        type IN (
          'match_found',
          'verification_submitted',
          'verification_approved',
          'verification_rejected',
          'item_recovered'
        )
      ),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link_page TEXT NOT NULL,
      reference_id TEXT,
      dedupe_key TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (user_id, dedupe_key),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      audit_id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_items_type_status_created
      ON items (report_type, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_items_category_type_status
      ON items (category, report_type, status);
    CREATE INDEX IF NOT EXISTS idx_items_user_created
      ON items (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_matches_status_score
      ON matches (verification_status, match_score DESC);
    CREATE INDEX IF NOT EXISTS idx_matches_lost_item
      ON matches (lost_item_id);
    CREATE INDEX IF NOT EXISTS idx_matches_found_item
      ON matches (found_item_id);
    CREATE INDEX IF NOT EXISTS idx_verifications_status_created
      ON verifications (status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created
      ON notifications (user_id, is_read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_user
      ON sessions (user_id);
  `);

  if (options?.seedDemoCatalog !== false) {
    seedInitialCatalog(db);
  }

  return db;
}

/**
 * Seeds representative campus lost-and-found desk entries strictly on an empty database.
 * Catalog profile owners have password_hash = NULL so they cannot be signed into.
 */
function seedInitialCatalog(db: Database.Database): void {
  const existing = db.prepare('SELECT COUNT(*) as count FROM items').get() as { count: number };
  if (existing.count > 0) return;

  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (user_id, name, email, password_hash, role, created_at)
    VALUES (?, ?, ?, NULL, 'student', ?)
  `);

  insertUser.run('sys-desk', 'Student Services Desk', 'recovery-desk@campus.internal', '2026-12-01T08:00:00.000Z');
  insertUser.run('sys-student-1', 'Ananya Rao', 'ananya.catalog@campus.internal', '2026-12-02T09:15:00.000Z');
  insertUser.run('sys-student-2', 'Rohan Mehta', 'rohan.catalog@campus.internal', '2026-12-03T10:30:00.000Z');
  insertUser.run('sys-student-3', 'Priya Nair', 'priya.catalog@campus.internal', '2026-12-04T11:45:00.000Z');

  const insertItem = db.prepare(`
    INSERT INTO items (
      item_id, report_type, item_name, description, private_details,
      ai_characteristics_json, image_url, category, color, location,
      timestamp, user_id, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const items = [
    [
      'item-found-headphones',
      'found',
      'Matte Black Over-Ear Wireless Headphones',
      'Over-ear wireless noise-canceling headphones found left on a study table near the south reading shelves. Cushioned earpads and brushed metal headband sliders.',
      'Light diagonal scuff on the left metallic slider extension; small green dot adhesive inside right earcup rim; Bluetooth pairs as "AR-Studio".',
      JSON.stringify(['over-ear cups', 'matte charcoal finish', 'brushed metal hinge', 'physical control buttons']),
      '/src/assets/images/item_headphones_1796894723538.jpg',
      'Electronics',
      'Black',
      'Main Library — Floor 2 Quiet Zone',
      '2026-12-09T16:40:00.000Z',
      'sys-desk',
      'matched',
      '2026-12-09T17:05:00.000Z',
    ],
    [
      'item-lost-headphones',
      'lost',
      'Black Wireless Headphones',
      'Left my matte black over-ear wireless headphones on a quiet study desk while packing up after afternoon reading. Standard black pads with silver metal arms.',
      'Scratch mark on left metal slider bar; tiny green tape dot inside the earcup mesh.',
      JSON.stringify(['wireless', 'over-ear', 'matte black', 'metal headband']),
      null,
      'Electronics',
      'Black',
      'Main Library — Floor 2 Quiet Zone',
      '2026-12-09T15:50:00.000Z',
      'sys-student-1',
      'matched',
      '2026-12-09T18:10:00.000Z',
    ],
    [
      'item-found-wallet',
      'found',
      'Dark Brown Pebbled Leather Bifold Wallet',
      'Closed brown leather bifold wallet turned in at the atrium help desk. Textured pebbled finish with dark stitched edges. Contents safely sealed and withheld for verification.',
      'Contains a metro transit pass from West Gate, two library receipt slips dated Dec 7, and a brass miniature guitar pick in the coin pocket.',
      JSON.stringify(['pebbled grain leather', 'bifold silhouette', 'contrast perimeter stitching']),
      '/src/assets/images/item_wallet_1796894722974.jpg',
      'Wallets & Purses',
      'Brown',
      'Student Union Atrium',
      '2026-12-09T12:15:00.000Z',
      'sys-desk',
      'open',
      '2026-12-09T12:30:00.000Z',
    ],
    [
      'item-found-bottle',
      'found',
      'Cobalt Blue Insulated Steel Water Bottle',
      'Wide-mouth insulated stainless steel bottle in matte cobalt blue with a matte black loop carry cap. Spotted beside the glass walkway seating bench.',
      'Small shallow dent along the bottom rim opposite the cap hinge; faded initials written in silver marker underneath the base.',
      JSON.stringify(['matte powder coat', 'stainless collar ring', 'black loop lid', 'cylindrical body']),
      '/src/assets/images/item_bottle_1796894723839.jpg',
      'Bottles & Containers',
      'Blue',
      'North Courtyard Bench Area',
      '2026-12-08T14:20:00.000Z',
      'sys-desk',
      'open',
      '2026-12-08T14:45:00.000Z',
    ],
    [
      'item-found-calculator',
      'found',
      'Graphite Scientific Graphing Calculator',
      'Dark gray graphing calculator with slide-on protective matte cover collected after the linear algebra afternoon lecture.',
      'Back battery cover holds a folded yellow formula index card and a pale blue lab locker sticker.',
      JSON.stringify(['graphite body', 'protective slide case', 'directional pad', 'monochrome trim']),
      '/src/assets/images/item_calculator_1796894725577.jpg',
      'Electronics',
      'Gray',
      'Lecture Hall Complex — Room 204',
      '2026-12-08T11:30:00.000Z',
      'sys-desk',
      'open',
      '2026-12-08T11:55:00.000Z',
    ],
    [
      'item-lost-backpack',
      'lost',
      'Deep Navy Ballistic Nylon Commuter Backpack',
      'Structured navy blue canvas and nylon backpack with dual horizontal front waterproof zippers and padded top handle. Misplaced near the corridor benches outside the software lab.',
      'Front upper zipper holds a silver USB-C hub and a red retractable lanyard; main sleeve has a spiral notebook labeled "Distributed Systems — Term 3".',
      JSON.stringify(['structured rectangular profile', 'waterproof matte zippers', 'dual front pockets', 'side bottle sleeves']),
      '/src/assets/images/item_backpack_1796894725067.jpg',
      'Bags & Backpacks',
      'Navy',
      'Computer Lab Block B',
      '2026-12-07T18:10:00.000Z',
      'sys-student-2',
      'open',
      '2026-12-07T19:00:00.000Z',
    ],
    [
      'item-recovered-wallet-lost',
      'lost',
      'Slate Campus ID Holder & Lanyard',
      'Rigid vertical card sleeve on a plain charcoal neck strap left after breakfast at the dining commons.',
      'Small brass keyring attached beside the clasp.',
      JSON.stringify(['vertical badge sleeve', 'charcoal fabric strap']),
      null,
      'ID Cards & Documents',
      'Gray',
      'Central Dining Commons',
      '2026-12-05T08:40:00.000Z',
      'sys-student-3',
      'recovered',
      '2026-12-05T09:10:00.000Z',
    ],
  ];

  const tx = db.transaction(() => {
    for (const row of items) {
      insertItem.run(...row);
    }

    db.prepare(`
      INSERT INTO matches (
        match_id, lost_item_id, found_item_id, match_score, scoring_method,
        match_reasons_json, suggested_questions_json, verification_status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'match-seed-headphones',
      'item-lost-headphones',
      'item-found-headphones',
      88,
      'attribute_rule',
      JSON.stringify([
        'Exact category match: Electronics.',
        'Matching primary color: Black.',
        'Same reported campus location: Main Library — Floor 2 Quiet Zone.',
        'Found within 50 minutes of the reported loss time.',
        'Shared visual descriptors: matte, black, over-ear, wireless, headphones, metal.',
      ]),
      JSON.stringify([
        'Are there any distinctive scratches, wear marks, or scuffs on the headband or earcups, and on which side?',
        'What Bluetooth device name appears when these headphones pair with your phone or laptop?',
        'Is there any small sticker, label, or marking tucked inside either earcup or hinge?',
      ]),
      'unverified',
      '2026-12-09T18:10:05.000Z',
      '2026-12-09T18:10:05.000Z'
    );
  });

  tx();
}

export function writeAuditLog(
  db: Database.Database,
  actorUserId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
  auditId: string
): void {
  db.prepare(`
    INSERT INTO audit_logs (audit_id, actor_user_id, action, entity_type, entity_id, summary, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(auditId, actorUserId, action, entityType, entityId, summary, new Date().toISOString());
}
