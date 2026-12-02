import { auth } from '../firebase';
import { UserRole } from '../types/domain';

export interface ServerAuthResponse {
  authenticated: boolean;
  uid: string;
  email: string | null;
  emailVerified: boolean;
  role: UserRole;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  reason: string;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly issues?: ValidationIssue[];

  constructor(message: string, status: number, issues?: ValidationIssue[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.issues = issues;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError('Not authenticated', 401);
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const message =
      typeof payload.message === 'string'
        ? payload.message
        : `Request failed with status ${response.status}`;
    const issues = Array.isArray(payload.issues)
      ? (payload.issues as ValidationIssue[])
      : undefined;
    throw new ApiError(message, response.status, issues);
  }
  return payload as T;
}

export const apiClient = {
  async verifySession(): Promise<ServerAuthResponse> {
    const headers = await getAuthHeaders();
    return requestJson<ServerAuthResponse>('/api/v1/auth/me', {
      method: 'GET',
      headers,
    });
  },

  async validateProduct<TProduct, TPricing>(payload: {
    product: TProduct;
    privatePricing?: TPricing | null;
  }): Promise<{
    valid: boolean;
    product: TProduct;
    privatePricing: TPricing | null;
    computed: { marginAmount: number | null; marginPercent: number | null };
  }> {
    const headers = await getAuthHeaders();
    return requestJson('/api/v1/validate/product', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  },

  async validateEntity<T>(
    entity: 'category' | 'subcategory' | 'supplier' | 'brand' | 'catalogue',
    payload: T,
  ): Promise<{ valid: boolean; data: T }> {
    const headers = await getAuthHeaders();
    return requestJson(`/api/v1/validate/${entity}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  },

  async planStorageUpload(payload: {
    namespace: string;
    entityId: string;
    secondaryId?: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }): Promise<{
    valid: boolean;
    plan: {
      storagePath: string;
      namespace: string;
      isImmutable: boolean;
      maxAllowedBytes: number;
    };
  }> {
    const headers = await getAuthHeaders();
    return requestJson('/api/v1/storage/plan-upload', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  },
};
