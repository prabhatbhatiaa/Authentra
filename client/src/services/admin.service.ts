import { apiJson } from '../lib/api';
import {
  AdminUserItem,
  AdminRoleItem,
  AdminPermissionsResponse,
} from '../types/admin.types';

export const adminClient = {
  async getUsers(): Promise<{ success: boolean; data: { users: AdminUserItem[] } }> {
    return apiJson('/api/admin/users', { method: 'GET' });
  },

  async getRoles(): Promise<{ success: boolean; data: { roles: AdminRoleItem[] } }> {
    return apiJson('/api/admin/roles', { method: 'GET' });
  },

  async getPermissions(): Promise<{ success: boolean; data: AdminPermissionsResponse }> {
    return apiJson('/api/admin/permissions', { method: 'GET' });
  },

  async assignRole(userId: string, roleId: string): Promise<{ success: boolean; message: string }> {
    return apiJson('/api/admin/roles/assign', {
      method: 'POST',
      body: JSON.stringify({ userId, roleId }),
    });
  },

  async revokeRole(userId: string, roleId: string): Promise<{ success: boolean; message: string }> {
    return apiJson('/api/admin/roles/revoke', {
      method: 'POST',
      body: JSON.stringify({ userId, roleId }),
    });
  },

  async updateUserStatus(
    userId: string,
    status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED',
    reason?: string
  ): Promise<{ success: boolean; message: string }> {
    return apiJson(`/api/admin/users/${userId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, reason }),
    });
  },
};
