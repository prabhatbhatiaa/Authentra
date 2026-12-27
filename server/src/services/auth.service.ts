import crypto from 'crypto';
import { prisma } from '../config/db.js';
import { hashPassword, verifyPassword, signToken, AuthTokenPayload } from '../utils/security.js';
import { generateCryptographicIdentity } from '../utils/did.js';
import { RegisterInput, LoginInput } from '../validators/auth.validator.js';
import { UserStatus, IdentityStatus, VerificationStatus } from '@prisma/client';

export class AuthService {
  async register(input: RegisterInput, clientMeta?: { ipAddress?: string; userAgent?: string }) {
    const existingUser = await prisma.user.findUnique({
      where: { email: input.email },
    });

    if (existingUser) {
      throw {
        statusCode: 409,
        code: 'USER_ALREADY_EXISTS',
        message: `An account with email ${input.email} already exists.`,
      };
    }

    // naye user ko existing org me auto-join nahi hone dena, hamesha alag tenant banao
    let orgName: string;
    let orgSlug: string;

    if (input.organizationName) {
      orgName = input.organizationName.trim();
      orgSlug = orgName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

      const existingOrg = await prisma.organization.findFirst({
        where: {
          OR: [{ slug: orgSlug }, { name: orgName }],
        },
      });

      if (existingOrg) {
        throw {
          statusCode: 409,
          code: 'ORGANIZATION_EXISTS',
          message: 'An organization with this name already exists. Request an administrator invite to join.',
        };
      }
    } else {
      const suffix = crypto.randomBytes(3).toString('hex');
      const emailPrefix = input.email.split('@')[0].toLowerCase();
      const sanitizedBase = emailPrefix.replace(/[^a-z0-9]+/g, '-').slice(0, 24);
      const base = sanitizedBase || 'workspace';
      orgName = `${base} Workspace (${suffix})`;
      orgSlug = `${base}-${suffix}`;
    }

    const passwordHash = await hashPassword(input.password);
    const { did, walletAddress } = generateCryptographicIdentity(input.walletAddress);

    // org, user, identity aur role ek hi transaction me create karo taaki orphan data na bache
    const result = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: orgName,
          slug: orgSlug,
        },
      });

      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          firstName: input.firstName || null,
          lastName: input.lastName || null,
          status: UserStatus.ACTIVE,
          organizationId: org.id,
        },
      });

      const identity = await tx.identity.create({
        data: {
          did,
          walletAddress,
          status: IdentityStatus.ACTIVE,
          verificationStatus: VerificationStatus.PENDING_VERIFICATION,
          userId: user.id,
        },
      });

      const assignedRole =
        (await tx.role.findFirst({ where: { name: 'ADMIN', organizationId: null } })) ||
        (await tx.role.findFirst({ where: { name: 'ADMIN' } })) ||
        (await tx.role.findFirst({ where: { name: 'USER' } }));

      if (assignedRole) {
        await tx.userRole.create({
          data: {
            userId: user.id,
            roleId: assignedRole.id,
          },
        });
      }

      await tx.auditEvent.create({
        data: {
          action: 'USER_REGISTERED',
          entity: 'USER',
          entityId: user.id,
          actorId: user.id,
          ipAddress: clientMeta?.ipAddress || null,
          userAgent: clientMeta?.userAgent || null,
          metadata: {
            email: user.email,
            did: identity.did,
            walletAddress: identity.walletAddress,
            organizationId: org.id,
          },
        },
      });

      return { organizationId: org.id, user, identity, roles: assignedRole ? [assignedRole.name] : [] };
    });

    const { organizationId } = result;

    const tokenPayload: AuthTokenPayload = {
      userId: result.user.id,
      email: result.user.email,
      organizationId,
      identityId: result.identity.id,
      did: result.identity.did,
      roles: result.roles,
    };

    const token = signToken(tokenPayload);

    return {
      token,
      user: {
        id: result.user.id,
        email: result.user.email,
        firstName: result.user.firstName,
        lastName: result.user.lastName,
        organizationId,
        identity: {
          id: result.identity.id,
          did: result.identity.did,
          walletAddress: result.identity.walletAddress,
          status: result.identity.status,
          verificationStatus: result.identity.verificationStatus,
        },
        roles: result.roles,
      },
    };
  }

  async login(input: LoginInput, clientMeta?: { ipAddress?: string; userAgent?: string }) {
    const user = await prisma.user.findUnique({
      where: { email: input.email },
      include: {
        identity: true,
        organization: true,
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw {
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      };
    }

    // password pehle check karo warna suspended accounts enumerate ho jayenge
    const isValid = await verifyPassword(user.passwordHash, input.password);
    if (!isValid) {
      throw {
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      };
    }

    if (user.status !== UserStatus.ACTIVE) {
      throw {
        statusCode: 403,
        code: 'ACCOUNT_INACTIVE',
        message: `Your account is ${user.status.toLowerCase()}. Please contact an administrator.`,
      };
    }

    const roles = user.userRoles.map((ur) => ur.role.name);
    const permissionSet = new Set<string>();
    for (const ur of user.userRoles) {
      for (const rp of ur.role.rolePermissions) {
        permissionSet.add(rp.permission.name);
      }
    }
    const permissions = Array.from(permissionSet);

    await prisma.auditEvent.create({
      data: {
        action: 'USER_LOGIN',
        entity: 'USER',
        entityId: user.id,
        actorId: user.id,
        ipAddress: clientMeta?.ipAddress || null,
        userAgent: clientMeta?.userAgent || null,
        metadata: {
          email: user.email,
          did: user.identity?.did,
          roles,
        },
      },
    });

    const tokenPayload: AuthTokenPayload = {
      userId: user.id,
      email: user.email,
      organizationId: user.organizationId,
      identityId: user.identity?.id,
      did: user.identity?.did,
      roles,
    };

    const token = signToken(tokenPayload);

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        organization: {
          id: user.organization.id,
          name: user.organization.name,
          slug: user.organization.slug,
        },
        identity: user.identity
          ? {
              id: user.identity.id,
              did: user.identity.did,
              walletAddress: user.identity.walletAddress,
              status: user.identity.status,
              verificationStatus: user.identity.verificationStatus,
            }
          : null,
        roles,
        permissions,
      },
    };
  }

  async getCurrentUser(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        identity: true,
        organization: true,
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
        message: 'User account not found.',
      };
    }

    const roles = user.userRoles.map((ur) => ur.role.name);
    const permissions = Array.from(
      new Set(
        user.userRoles.flatMap((ur) =>
          ur.role.rolePermissions.map((rp) => rp.permission.name)
        )
      )
    );

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      status: user.status,
      organization: {
        id: user.organization.id,
        name: user.organization.name,
        slug: user.organization.slug,
      },
      identity: user.identity
        ? {
            id: user.identity.id,
            did: user.identity.did,
            walletAddress: user.identity.walletAddress,
            status: user.identity.status,
            verificationStatus: user.identity.verificationStatus,
            createdAt: user.identity.createdAt,
          }
        : null,
      roles,
      permissions,
    };
  }

  async logout(userId: string, clientMeta?: { ipAddress?: string; userAgent?: string }) {
    await prisma.auditEvent.create({
      data: {
        action: 'USER_LOGOUT',
        entity: 'USER',
        entityId: userId,
        actorId: userId,
        ipAddress: clientMeta?.ipAddress || null,
        userAgent: clientMeta?.userAgent || null,
      },
    });
    return { success: true };
  }
}

export const authService = new AuthService();
