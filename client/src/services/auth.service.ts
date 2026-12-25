import { apiJson } from '../lib/api';
import { AuthResponse, UserProfile } from '../types/auth.types';

export const authClient = {
  async register(payload: {
    email: string;
    password: string;
    firstName?: string;
    lastName?: string;
    organizationName?: string;
    walletAddress?: string;
  }): Promise<AuthResponse> {
    return apiJson<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async login(payload: { email: string; password: string }): Promise<AuthResponse> {
    return apiJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getMe(): Promise<{ success: boolean; data: { user: UserProfile } }> {
    return apiJson<{ success: boolean; data: { user: UserProfile } }>('/api/auth/me', {
      method: 'GET',
    });
  },

  async logout(): Promise<void> {
    try {
      await apiJson('/api/auth/logout', { method: 'POST' });
    } finally {
      localStorage.removeItem('authentra_user');
      window.dispatchEvent(new Event('authentra_auth_change'));
    }
  },
};
