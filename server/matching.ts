import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AiRunStatus, ScoringMethod } from '../shared/types.ts';
import type { ItemRow } from './db.ts';
import {
  isGeminiConfigured,
  scoreCandidatePairWithGemini,
  type ScoredPairOutput,
} from './gemini.ts';
import { readLocalItemImage } from './uploads.ts';

const MATCH_THRESHOLD = 45;
const MAX_CANDIDATES_PER_SCAN = 8;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'near', 'from', 'that', 'this', 'left', 'found',
  'lost', 'item', 'very', 'some', 'have', 'been', 'were', 'was', 'into', 'onto',
  'after', 'before', 'about', 'around', 'side', 'inside', 'outside', 'campus',
  'small', 'large', 'medium', 'dark', 'light',
]);

const COLOR_SYNONYMS: Record<string, string[]> = {
  black: ['charcoal', 'midnight', 'onyx', 'ebony', 'jet', 'graphite'],
  blue: ['navy', 'cobalt', 'royal', 'slate', 'indigo', 'sapphire', 'azure'],
  brown: ['espresso', 'tan', 'leather', 'chestnut', 'camel', 'bronze', 'walnut'],
  gray: ['grey', 'graphite', 'silver', 'slate', 'ash', 'charcoal', 'metallic'],
  white: ['ivory', 'cream', 'off-white', 'pearl', 'chalk'],
  red: ['maroon', 'burgundy', 'crimson', 'scarlet', 'wine'],
  green: ['olive', 'forest', 'sage', 'emerald', 'mint', 'teal'],
};

function normalizeColorFamily(raw: string): string {
  const lower = raw.trim().toLowerCase();
  for (const [family, variants] of Object.entries(COLOR_SYNONYMS)) {
    if (lower.includes(family) || variants.some((v) => lower.includes(v))) {
      return family;
    }
  }
  return lower;
}

function tokenize(text: string): Set<string> {
  const matches = text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  return new Set(matches.filter((word) => !STOP_WORDS.has(word)));
}

export function buildCategoryVerificationQuestions(category: string): string[] {
  switch (category) {
    case 'Electronics':
      return [
        'Describe any wear marks, scuffs, scratches, or protective stickers and their exact position.',
        'What lock-screen description, paired Bluetooth name, or accessory detail is unique to this device?',
        'What brand, model variant, or contents inside any case or battery cover can you confirm?',
      ];
    case 'Wallets & Purses':
      return [
        'List two specific non-sensitive items kept inside (such as a transit card, receipt, or keepsake).',
        'How many card slots or compartments are inside, and is there any visible interior wear?',
        'What brand label or embossing appears inside the fold?',
      ];
    case 'Bags & Backpacks':
      return [
        'Name two or three specific items stored inside the front or main compartment.',
        'Are there any keychains, pins, tags, or interior labels attached to the bag?',
        'Describe any wear on the straps, base corners, or zipper pulls.',
      ];
    case 'ID Cards & Documents':
      return [
        'State the holder type, strap or sleeve detail, and any keyring attached.',
        'Confirm your department or issuing cohort printed on the card (verified privately by staff).',
        'Were any secondary slips, stickers, or passes tucked inside the sleeve?',
      ];
    case 'Bottles & Containers':
      return [
        'Are there any dents, scratches, stickers, or written initials, and where are they located?',
        'Describe the lid mechanism, interior spout/straw color, or approximate capacity.',
        'Does the base have a silicone boot, logo mark, or worn paint ring?',
      ];
    case 'Keys & Access Fobs':
      return [
        'How many total keys or fobs are on the ring, and what colors or shapes are they?',
        'Describe any keychain charm, tag, lanyard pattern, or carabiner clip attached.',
        'Which key is distinctive by shape, coating, or engraving?',
      ];
    default:
      return [
        'Describe any unique mark, wear spot, inscription, or detail not shown in the public listing.',
        'Where precisely in the area do you recall last having this item, and in what condition?',
        'Mention any companion piece, label, or inside detail that only the owner would know.',
      ];
  }
}

export function parseCharacteristics(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Transparent deterministic baseline attribute comparator used strictly when
 * GEMINI_API_KEY is unset or unreachable. Always stored as scoringMethod: 'attribute_rule'
 * so the interface never presents heuristic scoring as Gemini AI output.
 */
export function scoreCandidatePairDeterministic(lost: ItemRow, found: ItemRow): ScoredPairOutput {
  let score = 0;
  const reasons: string[] = [];

  // 1. Category (0 - 30)
  if (lost.category === found.category) {
    score += 30;
    reasons.push(`Exact category match: ${lost.category}.`);
  } else {
    const lostTokens = tokenize(`${lost.item_name} ${lost.description}`);
    const foundTokens = tokenize(`${found.item_name} ${found.description}`);
    const overlap = [...lostTokens].filter((t) => foundTokens.has(t));
    if (overlap.length >= 2) {
      score += 10;
      reasons.push(`Related cross-category keywords: ${overlap.slice(0, 4).join(', ')}.`);
    }
  }

  // 2. Color (0 - 18)
  const lostColor = lost.color.trim().toLowerCase();
  const foundColor = found.color.trim().toLowerCase();
  if (lostColor === foundColor) {
    score += 18;
    reasons.push(`Matching primary color: ${found.color}.`);
  } else if (normalizeColorFamily(lostColor) === normalizeColorFamily(foundColor)) {
    score += 12;
    reasons.push(`Closely related color tone (${lost.color} vs. ${found.color}).`);
  }

  // 3. Location proximity (0 - 20)
  const lostLoc = lost.location.trim().toLowerCase();
  const foundLoc = found.location.trim().toLowerCase();
  if (lostLoc === foundLoc) {
    score += 20;
    reasons.push(`Same reported campus location: ${found.location}.`);
  } else {
    const locOverlap = [...tokenize(lostLoc)].filter((t) => tokenize(foundLoc).has(t));
    if (locOverlap.length > 0) {
      score += 11;
      reasons.push(`Nearby building or zone overlap (${locOverlap.slice(0, 3).join(', ')}).`);
    }
  }

  // 4. Timestamp alignment (0 - 14)
  const lostMs = Date.parse(lost.timestamp);
  const foundMs = Date.parse(found.timestamp);
  if (!Number.isNaN(lostMs) && !Number.isNaN(foundMs)) {
    const diffHours = (foundMs - lostMs) / (1000 * 60 * 60);
    if (diffHours >= -2 && diffHours <= 4) {
      score += 14;
      const mins = Math.abs(Math.round(diffHours * 60));
      reasons.push(`Reported within ${mins <= 90 ? `${mins} minutes` : `${Math.round(Math.abs(diffHours))} hours`} of each other.`);
    } else if (diffHours >= -6 && diffHours <= 48) {
      score += 10;
      reasons.push(`Timestamps align within ${Math.max(1, Math.round(Math.abs(diffHours)))} hours.`);
    } else if (diffHours >= -24 && diffHours <= 168) {
      score += 5;
      reasons.push('Both reports fall within the same 7-day window.');
    }
  }

  // 5. Title, description, and characteristic lexical overlap (0 - 18)
  const lostChars = parseCharacteristics(lost.ai_characteristics_json);
  const foundChars = parseCharacteristics(found.ai_characteristics_json);
  const lostBag = tokenize(`${lost.item_name} ${lost.description} ${lostChars.join(' ')}`);
  const foundBag = tokenize(`${found.item_name} ${found.description} ${foundChars.join(' ')}`);
  const shared = [...lostBag].filter((token) => foundBag.has(token));

  if (shared.length > 0) {
    const unionSize = new Set([...lostBag, ...foundBag]).size || 1;
    const lexicalRatio = shared.length / Math.min(unionSize, 10);
    const lexicalScore = Math.min(18, Math.round(lexicalRatio * 18));
    score += lexicalScore;
    reasons.push(`Shared visible descriptors: ${shared.slice(0, 6).join(', ')}.`);
  }

  const clampedScore = Math.max(0, Math.min(99, score));
  return {
    matchScore: clampedScore,
    matchReasons: reasons.length > 0 ? reasons : ['Minimal attribute overlap found.'],
    suggestedQuestions: buildCategoryVerificationQuestions(found.category),
  };
}

export function createDeduplicatedNotification(
  db: Database.Database,
  params: {
    userId: string;
    type:
      | 'match_found'
      | 'verification_submitted'
      | 'verification_approved'
      | 'verification_rejected'
      | 'item_recovered';
    title: string;
    message: string;
    linkPage: string;
    referenceId: string | null;
    dedupeKey: string;
  }
): boolean {
  const result = db
    .prepare(`
      INSERT OR IGNORE INTO notifications (
        notification_id, user_id, type, title, message, link_page,
        reference_id, dedupe_key, is_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `)
    .run(
      crypto.randomUUID(),
      params.userId,
      params.type,
      params.title,
      params.message,
      params.linkPage,
      params.referenceId,
      params.dedupeKey,
      new Date().toISOString()
    );
  return result.changes > 0;
}

export async function runMatchingForItem(
  db: Database.Database,
  sourceItem: ItemRow,
  uploadsDir: string,
  options?: { requireGemini?: boolean }
): Promise<AiRunStatus> {
  if (sourceItem.status === 'recovered' || sourceItem.status === 'closed') {
    return {
      method: isGeminiConfigured() ? 'gemini' : 'attribute_rule',
      available: isGeminiConfigured(),
      message: 'Recovered or closed items are excluded from matching.',
      evaluatedCandidates: 0,
      matchesSaved: 0,
    };
  }

  const oppositeType = sourceItem.report_type === 'lost' ? 'found' : 'lost';
  const rawCandidates = db
    .prepare(`
      SELECT *
      FROM items
      WHERE report_type = ?
        AND status IN ('open', 'matched')
        AND item_id != ?
      ORDER BY CASE WHEN category = ? THEN 0 ELSE 1 END, created_at DESC
      LIMIT ?
    `)
    .all(oppositeType, sourceItem.item_id, sourceItem.category, MAX_CANDIDATES_PER_SCAN) as ItemRow[];

  if (rawCandidates.length === 0) {
    return {
      method: isGeminiConfigured() ? 'gemini' : 'attribute_rule',
      available: isGeminiConfigured(),
      message: 'No active opposite-type reports are currently open for comparison.',
      evaluatedCandidates: 0,
      matchesSaved: 0,
    };
  }

  const useGemini = isGeminiConfigured();
  if (options?.requireGemini && !useGemini) {
    return {
      method: 'attribute_rule',
      available: false,
      message:
        'Gemini AI matching requires GEMINI_API_KEY in Settings > Secrets. Existing results reflect transparent attribute rules.',
      evaluatedCandidates: 0,
      matchesSaved: 0,
    };
  }

  let methodUsed: ScoringMethod = useGemini ? 'gemini' : 'attribute_rule';
  let geminiFallbackReason: string | null = useGemini
    ? null
    : 'Gemini API key is not configured in server secrets; scored with transparent attribute rules (AI analysis pending).';
  let matchesSaved = 0;

  for (const candidate of rawCandidates) {
    const lost = sourceItem.report_type === 'lost' ? sourceItem : candidate;
    const found = sourceItem.report_type === 'found' ? sourceItem : candidate;

    // Preserve already-approved or dismissed match dispositions.
    const existing = db
      .prepare(`SELECT match_id, verification_status FROM matches WHERE lost_item_id = ? AND found_item_id = ?`)
      .get(lost.item_id, found.item_id) as { match_id: string; verification_status: string } | undefined;

    if (existing && (existing.verification_status === 'approved' || existing.verification_status === 'dismissed')) {
      continue;
    }

    let scored: ScoredPairOutput;
    let pairMethod: ScoringMethod = methodUsed;

    if (methodUsed === 'gemini') {
      try {
        scored = await scoreCandidatePairWithGemini(
          {
            itemName: lost.item_name,
            category: lost.category,
            color: lost.color,
            location: lost.location,
            timestamp: lost.timestamp,
            description: lost.description,
            aiCharacteristics: parseCharacteristics(lost.ai_characteristics_json),
            image: readLocalItemImage(lost.image_url, uploadsDir),
          },
          {
            itemName: found.item_name,
            category: found.category,
            color: found.color,
            location: found.location,
            timestamp: found.timestamp,
            description: found.description,
            aiCharacteristics: parseCharacteristics(found.ai_characteristics_json),
            image: readLocalItemImage(found.image_url, uploadsDir),
          }
        );
      } catch (err) {
        if (options?.requireGemini) {
          throw err;
        }
        methodUsed = 'attribute_rule';
        pairMethod = 'attribute_rule';
        geminiFallbackReason =
          err instanceof Error
            ? `${err.message} Baseline attribute rules were applied instead.`
            : 'Gemini matching temporarily unavailable; baseline attribute rules were applied instead.';
        scored = scoreCandidatePairDeterministic(lost, found);
      }
    } else {
      scored = scoreCandidatePairDeterministic(lost, found);
    }

    if (scored.matchScore < MATCH_THRESHOLD) {
      continue;
    }

    const nowIso = new Date().toISOString();
    const matchId = existing?.match_id ?? `match-${crypto.randomUUID().slice(0, 12)}`;

    if (existing) {
      db.prepare(`
        UPDATE matches
        SET match_score = ?,
            scoring_method = ?,
            match_reasons_json = ?,
            suggested_questions_json = ?,
            updated_at = ?
        WHERE match_id = ?
      `).run(
        scored.matchScore,
        pairMethod,
        JSON.stringify(scored.matchReasons),
        JSON.stringify(scored.suggestedQuestions),
        nowIso,
        matchId
      );
    } else {
      db.prepare(`
        INSERT INTO matches (
          match_id, lost_item_id, found_item_id, match_score, scoring_method,
          match_reasons_json, suggested_questions_json, verification_status,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'unverified', ?, ?)
      `).run(
        matchId,
        lost.item_id,
        found.item_id,
        scored.matchScore,
        pairMethod,
        JSON.stringify(scored.matchReasons),
        JSON.stringify(scored.suggestedQuestions),
        nowIso,
        nowIso
      );
    }

    db.prepare(`UPDATE items SET status = 'matched' WHERE item_id IN (?, ?) AND status = 'open'`).run(
      lost.item_id,
      found.item_id
    );

    matchesSaved += 1;

    // Deduplicated notifications strictly keyed on match + pair type so re-scans never spam users.
    createDeduplicatedNotification(db, {
      userId: lost.user_id,
      type: 'match_found',
      title: `Potential match found (${scored.matchScore}/100)`,
      message: `"${found.item_name}" reported near ${found.location} may match your lost report "${lost.item_name}". Ownership verification is required.`,
      linkPage: 'matches',
      referenceId: matchId,
      dedupeKey: `match_found:${matchId}:lost`,
    });

    if (found.user_id !== lost.user_id) {
      createDeduplicatedNotification(db, {
        userId: found.user_id,
        type: 'match_found',
        title: `Possible owner report linked (${scored.matchScore}/100)`,
        message: `A lost report ("${lost.item_name}") may correspond to the found item you logged: "${found.item_name}". Wait for desk verification.`,
        linkPage: 'matches',
        referenceId: matchId,
        dedupeKey: `match_found:${matchId}:found`,
      });
    }
  }

  return {
    method: methodUsed,
    available: methodUsed === 'gemini',
    message:
      geminiFallbackReason ??
      `Gemini multimodal scan checked ${rawCandidates.length} candidate report${rawCandidates.length === 1 ? '' : 's'} and linked ${matchesSaved} potential match${matchesSaved === 1 ? '' : 'es'}.`,
    evaluatedCandidates: rawCandidates.length,
    matchesSaved,
  };
}
