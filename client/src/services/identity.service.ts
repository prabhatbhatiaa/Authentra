import { apiJson } from '../lib/api';
import { DetailedIdentity, ResolveIdentityResponse } from '../types/identity.types';

export const identityClient = {
  async getMyIdentity(): Promise<{ success: boolean; data: { identity: DetailedIdentity } }> {
    return apiJson('/api/identity/me', { method: 'GET' });
  },

  async resolveDid(did: string): Promise<{ success: boolean; data: { identity: ResolveIdentityResponse } }> {
    return apiJson(`/api/identity/resolve/${encodeURIComponent(did)}`, { method: 'GET' });
  },

  async updateStatus(
    id: string,
    status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED',
    reason?: string
  ): Promise<{ success: boolean; message: string; data: { identity: any } }> {
    return apiJson(`/api/identity/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, reason }),
    });
  },

  async updateVerification(
    id: string,
    verificationStatus: 'UNVERIFIED' | 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED',
    notes?: string
  ): Promise<{ success: boolean; message: string; data: { identity: any } }> {
    return apiJson(`/api/identity/${id}/verify`, {
      method: 'POST',
      body: JSON.stringify({ verificationStatus, notes }),
    });
  },
};
