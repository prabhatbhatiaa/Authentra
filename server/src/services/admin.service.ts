import { prisma } from '../config/db.js';
import { UserStatus } from '@prisma/client';

export class AdminService {
  async listUsers(organizationId: string) {
    const users = await prisma.user.findMany({
      where: { organizationId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        status: true,
        createdAt: true,
        identity: {
          select: {
            id: true,
            did: true,
            walletAddress: true,
            status: true,
            verificationStatus: true,
          },
        },
        userRoles: {
          select: {
            role: {
              select: {
                id: true,
                name: true,
                description: true,
                isSystem: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return users.map((u) => ({
      id: u.id,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      status: u.status,
      createdAt: u.createdAt,
      identity: u.identity,
      roles: u.userRoles.map((ur) => ur.role),
    }));
  }

  async listRoles(organizationId: string) {
    const roles = await prisma.role.findMany({
      where: {
        OR: [{ organizationId }, { organizationId: null }],
      },
      include: {
        rolePermissions: {
          include: {
            permission: true,
          },
        },
        _count: {
          select: {
            userRoles: {
              where: {
                user: { organizationId },
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return roles.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.userRoles,
      permissions: r.rolePermissions.map((rp) => rp.permission),
    }));
  }

  async listPermissions() {
    const permissions = await prisma.permission.findMany({
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });

    const categorized: Record<string, typeof permissions> = {};
    for (const p of permissions) {
      if (!categorized[p.category]) {
        categorized[p.category] = [];
      }
      categorized[p.category].push(p);
    }

    return {
      total: permissions.length,
      permissions,
      byCategory: categorized,
    };
  }

  // khud ka role change karna block hai, warna admin khud ko lockout ya escalate kar lega
  async assignRole(
    actorId: string,
    actorOrganizationId: string,
    targetUserId: string,
    roleId: string,
    clientMeta?: { ipAddress?: string; userAgent?: string }
  ) {
    if (actorId === targetUserId) {
      throw {
        statusCode: 400,
        code: 'SELF_PRIVILEGE_MODIFICATION_PROHIBITED',
        message: 'Security policy: You cannot modify your own roles or privileges.',
      };
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
    });

    if (!targetUser) {
      throw {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
        message: 'Target user account not found.',
      };
    }

    // dusre org ke user ko touch nahi karne dena
    if (targetUser.organizationId !== actorOrganizationId) {
      throw {
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Cannot modify roles for a user outside your organization.',
      };
    }

    const role = await prisma.role.findUnique({
      where: { id: roleId },
    });

    if (!role) {
      throw {
        statusCode: 404,
        code: 'ROLE_NOT_FOUND',
        message: 'Role not found.',
      };
    }

    if (role.organizationId !== null && role.organizationId !== actorOrganizationId) {
      throw {
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Cannot assign a role that belongs to another organization.',
      };
    }

    const existing = await prisma.userRole.findUnique({
      where: {
        userId_roleId: {
          userId: targetUserId,
          roleId,
        },
      },
    });

    if (existing) {
      throw {
        statusCode: 409,
        code: 'ROLE_ALREADY_ASSIGNED',
        message: `Role ${role.name} is already assigned to this user.`,
      };
    }

    await prisma.userRole.create({
      data: {
        userId: targetUserId,
        roleId,
      },
    });

    await prisma.auditEvent.create({
      data: {
        action: 'ROLE_ASSIGNED',
        entity: 'USER_ROLE',
        entityId: targetUserId,
        actorId,
        ipAddress: clientMeta?.ipAddress || null,
        userAgent: clientMeta?.userAgent || null,
        metadata: {
          targetUserId,
          targetEmail: targetUser.email,
          roleId: role.id,
          roleName: role.name,
        },
      },
    });

    return { success: true, message: `Role ${role.name} assigned successfully.` };
  }

  async revokeRole(
    actorId: string,
    actorOrganizationId: string,
    targetUserId: string,
    roleId: string,
    clientMeta?: { ipAddress?: string; userAgent?: string }
  ) {
    if (actorId === targetUserId) {
      throw {
        statusCode: 400,
        code: 'SELF_PRIVILEGE_MODIFICATION_PROHIBITED',
        message: 'Security policy: You cannot modify your own roles or privileges.',
      };
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
    });

    if (!targetUser) {
      throw {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
        message: 'Target user account not found.',
      };
    }

    if (targetUser.organizationId !== actorOrganizationId) {
      throw {
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Cannot revoke roles for a user outside your organization.',
      };
    }

    const role = await prisma.role.findUnique({
      where: { id: roleId },
    });

    if (!role) {
      throw {
        statusCode: 404,
        code: 'ROLE_NOT_FOUND',
        message: 'Role not found.',
      };
    }

    if (role.organizationId !== null && role.organizationId !== actorOrganizationId) {
      throw {
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Cannot revoke a role that belongs to another organization.',
      };
    }

    const existing = await prisma.userRole.findUnique({
      where: {
        userId_roleId: {
          userId: targetUserId,
          roleId,
        },
      },
    });

    if (!existing) {
      throw {
        statusCode: 404,
        code: 'ROLE_NOT_ASSIGNED',
        message: `User does not have role ${role.name} assigned.`,
      };
    }

    await prisma.userRole.delete({
      where: {
        userId_roleId: {
          userId: targetUserId,
          roleId,
        },
      },
    });

    await prisma.auditEvent.create({
      data: {
        action: 'ROLE_REVOKED',
        entity: 'USER_ROLE',
        entityId: targetUserId,
        actorId,
        ipAddress: clientMeta?.ipAddress || null,
        userAgent: clientMeta?.userAgent || null,
        metadata: {
          targetUserId,
          targetEmail: targetUser.email,
          roleId: role.id,
          roleName: role.name,
        },
      },
    });

    return { success: true, message: `Role ${role.name} revoked successfully.` };
  }

  async updateUserStatus(
    actorId: string,
    actorOrganizationId: string,
    targetUserId: string,
    status: UserStatus,
    reason?: string,
    clientMeta?: { ipAddress?: string; userAgent?: string }
  ) {
    if (actorId === targetUserId) {
      throw {
        statusCode: 400,
        code: 'SELF_MODIFICATION_PROHIBITED',
        message: 'Security policy: You cannot change your own account status.',
      };
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
    });

    if (!targetUser) {
      throw {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
        message: 'Target user account not found.',
      };
    }

    if (targetUser.organizationId !== actorOrganizationId) {
      throw {
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Cannot modify account status for a user outside your organization.',
      };
    }

    const updated = await prisma.user.update({
      where: { id: targetUserId },
      data: { status },
    });

    await prisma.auditEvent.create({
      data: {
        action: 'USER_STATUS_UPDATED',
        entity: 'USER',
        entityId: targetUserId,
        actorId,
        ipAddress: clientMeta?.ipAddress || null,
        userAgent: clientMeta?.userAgent || null,
        metadata: {
          newStatus: status,
          reason,
        },
      },
    });

    return updated;
  }
}

export const adminService = new AdminService();
