import type {
  AdminBootstrapStatus,
  AiRunStatus,
  AuditLogRecord,
  ImageAnalysisResult,
  ItemCategory,
  ItemRecord,
  MatchRecord,
  NotificationRecord,
  PublicStats,
  PublicUser,
  RecoveryRecord,
  ReportType,
  UserRole,
  VerificationRecord,
} from '../../shared/types.ts';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// Held strictly in module/React runtime memory (never written to localStorage or sessionStorage).
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const message =
      payload && typeof payload.error === 'string'
        ? payload.error
        : `Request failed with status ${response.status}.`;
    const code = payload && typeof payload.code === 'string' ? payload.code : undefined;
    throw new ApiError(message, response.status, code);
  }

  return payload as T;
}

export const api = {
  getPublicStats: () => request<PublicStats>('/api/stats/public'),
  getAdminBootstrapStatus: () => request<AdminBootstrapStatus>('/api/auth/admin-bootstrap-status'),

  register: (body: { name: string; email: string; password: string }) =>
    request<{ token: string; expiresAt: string; user: PublicUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    request<{ token: string; expiresAt: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  claimAdmin: (body: { name: string; email: string; password: string; passcode?: string }) =>
    request<{ token: string; expiresAt: string; user: PublicUser }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getMe: () => request<{ user: PublicUser; aiConfigured: boolean }>('/api/auth/me'),

  uploadImage: (dataUrl: string) =>
    request<{ filename: string; imageUrl: string }>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  analyzeImage: (dataUrl: string) =>
    request<{ analysis: ImageAnalysisResult }>('/api/ai/analyze-image', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  listItems: (filters?: {
    reportType?: 'all' | ReportType;
    category?: string;
    status?: string;
    q?: string;
    limit?: number;
  }) => {
    const params = new URLSearchParams();
    if (filters?.reportType && filters.reportType !== 'all') params.set('reportType', filters.reportType);
    if (filters?.category && filters.category !== 'all') params.set('category', filters.category);
    if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters?.q?.trim()) params.set('q', filters.q.trim());
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return request<{ items: ItemRecord[] }>(`/api/items${qs ? `?${qs}` : ''}`);
  },

  listMyItems: () => request<{ items: ItemRecord[] }>('/api/items/mine'),

  getItem: (itemId: string) => request<{ item: ItemRecord }>(`/api/items/${encodeURIComponent(itemId)}`),

  createItem: (body: {
    reportType: ReportType;
    itemName: string;
    description: string;
    privateDetails: string;
    aiCharacteristics: string[];
    imageUrl: string | null;
    category: ItemCategory;
    color: string;
    location: string;
    timestamp: string;
  }) =>
    request<{ item: ItemRecord; matchRun: AiRunStatus }>('/api/items', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateItem: (
    itemId: string,
    body: Partial<{
      itemName: string;
      description: string;
      privateDetails: string;
      category: ItemCategory;
      color: string;
      location: string;
      timestamp: string;
      status: ItemRecord['status'];
    }>
  ) =>
    request<{ item: ItemRecord }>(`/api/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteItem: (itemId: string) =>
    request<{ ok: boolean }>(`/api/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    }),

  listMatches: () => request<{ matches: MatchRecord[]; aiConfigured: boolean }>('/api/matches'),

  runMatchScan: (requireGemini = false) =>
    request<{ run: AiRunStatus }>('/api/matches/run', {
      method: 'POST',
      body: JSON.stringify({ requireGemini }),
    }),

  dismissMatch: (matchId: string) =>
    request<{ ok: boolean }>(`/api/matches/${encodeURIComponent(matchId)}/dismiss`, {
      method: 'PATCH',
    }),

  submitVerification: (body: { matchId: string; answers: string[]; additionalProof: string }) =>
    request<{ verification: VerificationRecord }>('/api/verifications', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listMyVerifications: () => request<{ verifications: VerificationRecord[] }>('/api/verifications/mine'),

  listNotifications: () =>
    request<{ notifications: NotificationRecord[]; unreadCount: number }>('/api/notifications'),

  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(`/api/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    }),

  markAllNotificationsRead: () =>
    request<{ ok: boolean }>('/api/notifications/read-all', {
      method: 'PATCH',
    }),

  adminOverview: () =>
    request<{
      stats: {
        totalUsers: number;
        totalReports: number;
        openReports: number;
        pendingVerifications: number;
        recoveredItems: number;
      };
      aiConfigured: boolean;
    }>('/api/admin/overview'),

  adminVerifications: () => request<{ verifications: VerificationRecord[] }>('/api/admin/verifications'),

  adminApproveRecovery: (body: {
    verificationId: string;
    handoverLocation: string;
    reviewerNotes: string;
    markRecoveredImmediately: boolean;
  }) =>
    request<{ recovery: RecoveryRecord }>('/api/admin/recoveries/approve', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  adminRejectRecovery: (body: { verificationId: string; reviewerNotes: string }) =>
    request<{ ok: boolean }>('/api/admin/recoveries/reject', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  adminRecoveries: () => request<{ recoveries: RecoveryRecord[] }>('/api/admin/recoveries'),

  adminCompleteRecovery: (recoveryId: string) =>
    request<{ ok: boolean }>(`/api/admin/recoveries/${encodeURIComponent(recoveryId)}/complete`, {
      method: 'PATCH',
    }),

  adminUsers: () => request<{ users: PublicUser[] }>('/api/admin/users'),

  adminUpdateUserRole: (userId: string, role: UserRole) =>
    request<{ user: PublicUser }>(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  adminAuditLogs: () => request<{ logs: AuditLogRecord[] }>('/api/admin/audit'),
};
