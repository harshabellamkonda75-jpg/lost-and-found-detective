export type UserRole = 'student' | 'admin';

export type ReportType = 'lost' | 'found';

export type ItemStatus = 'open' | 'matched' | 'recovered' | 'closed';

export type VerificationStatus =
  | 'unverified'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'dismissed';

export type RecoveryStatus = 'approved_for_pickup' | 'recovered' | 'rejected';

export type ScoringMethod = 'gemini' | 'attribute_rule';

export const ITEM_CATEGORIES = [
  'Electronics',
  'ID Cards & Documents',
  'Wallets & Purses',
  'Bags & Backpacks',
  'Books & Stationery',
  'Keys & Access Fobs',
  'Bottles & Containers',
  'Accessories & Eyewear',
  'Clothing',
  'Other',
] as const;

export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const CAMPUS_LOCATIONS = [
  'Main Library — Floor 1',
  'Main Library — Floor 2 Quiet Zone',
  'Science & Engineering Hall',
  'Lecture Hall Complex — Room 204',
  'Student Union Atrium',
  'Central Dining Commons',
  'Computer Lab Block B',
  'Recreation & Athletics Center',
  'North Courtyard Bench Area',
  'Transit Shuttle Stop — Gate A',
  'Student Services Recovery Desk',
  'Other Campus Location',
] as const;

export type AppPage =
  | 'landing'
  | 'auth'
  | 'dashboard'
  | 'report-lost'
  | 'report-found'
  | 'browse'
  | 'my-reports'
  | 'matches'
  | 'verify'
  | 'admin';

export interface PublicUser {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
  isSystemProfile?: boolean;
}

export interface ItemRecord {
  itemId: string;
  reportType: ReportType;
  itemName: string;
  description: string;
  privateDetails?: string | null;
  aiCharacteristics: string[];
  imageUrl: string | null;
  category: ItemCategory;
  color: string;
  location: string;
  timestamp: string;
  userId: string;
  reporterName: string;
  status: ItemStatus;
  createdAt: string;
  hasPrivateDetails: boolean;
  isOwner?: boolean;
}

export interface MatchRecord {
  matchId: string;
  lostItemId: string;
  foundItemId: string;
  matchScore: number;
  scoringMethod: ScoringMethod;
  matchReasons: string[];
  suggestedQuestions: string[];
  verificationStatus: VerificationStatus;
  createdAt: string;
  updatedAt: string;
  lostItem: ItemRecord;
  foundItem: ItemRecord;
  hasUserVerification?: boolean;
  verificationId?: string | null;
}

export interface VerificationRecord {
  verificationId: string;
  matchId: string;
  claimantUserId: string;
  claimantName: string;
  claimantEmail?: string;
  questions: string[];
  answers: string[];
  additionalProof: string;
  status: 'pending_review' | 'approved' | 'rejected';
  reviewerId: string | null;
  reviewerName?: string | null;
  reviewerNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
  match?: MatchRecord;
}

export interface RecoveryRecord {
  recoveryId: string;
  matchId: string;
  approvedBy: string;
  approvedByName: string;
  recoveryStatus: RecoveryStatus;
  handoverLocation: string;
  handoverNotes: string;
  recoveredAt: string;
  lostItemName?: string;
  foundItemName?: string;
  claimantName?: string;
}

export interface NotificationRecord {
  notificationId: string;
  userId: string;
  type:
    | 'match_found'
    | 'verification_submitted'
    | 'verification_approved'
    | 'verification_rejected'
    | 'item_recovered';
  title: string;
  message: string;
  linkPage: AppPage;
  referenceId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogRecord {
  auditId: string;
  actorUserId: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface ImageAnalysisResult {
  category: ItemCategory;
  primaryColor: string;
  secondaryColors: string[];
  characteristics: string[];
  suggestedTitle: string;
  publicDescription: string;
  privacyWarnings: string[];
  model: string;
}

export interface AiRunStatus {
  method: ScoringMethod;
  available: boolean;
  message: string;
  evaluatedCandidates: number;
  matchesSaved: number;
}

export interface PublicStats {
  openLostCount: number;
  openFoundCount: number;
  activeMatchesCount: number;
  recoveredCount: number;
}

export interface AdminBootstrapStatus {
  hasAdmin: boolean;
  requiresPasscode: boolean;
  canClaim: boolean;
}

/**
 * Validates that an image URL resolves exclusively to local static assets
 * or verified server-hosted uploads, blocking javascript:, data:, or remote hosts.
 */
export function isSafeImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('/api/uploads/')) {
    return /^\/api\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/i.test(url);
  }
  if (url.startsWith('/src/assets/images/')) {
    return /^\/src\/assets\/images\/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(url);
  }
  return false;
}
