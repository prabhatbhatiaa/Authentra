import { PrismaClient, UserStatus, IdentityStatus, VerificationStatus } from '@prisma/client';
import argon2 from 'argon2';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const prisma = new PrismaClient();

async function hashSeedPassword(plain: string): Promise<string> {
  return argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

async function main() {
  console.log('🌱 Starting Authentra database seed...');

  // foreign key constraints ki wajah se ulte order me delete karna padta hai
  await prisma.auditEvent.deleteMany();
  await prisma.blockchainTransaction.deleteMany();
  await prisma.assetOwnership.deleteMany();
  await prisma.asset.deleteMany();
  await prisma.rolePermission.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.permission.deleteMany();
  await prisma.role.deleteMany();
  await prisma.identity.deleteMany();
  await prisma.user.deleteMany();
  await prisma.organization.deleteMany();

  console.log('🧹 Cleaned existing records.');

  const permissionsData = [
    { name: 'IDENTITY_CREATE', category: 'IDENTITY', description: 'Can register new Authentra digital identities' },
    { name: 'IDENTITY_READ', category: 'IDENTITY', description: 'Can view user identities and DID specifications' },
    { name: 'ROLE_ASSIGN', category: 'RBAC', description: 'Can assign roles to users within organization' },
    { name: 'ROLE_REVOKE', category: 'RBAC', description: 'Can revoke roles from users' },
    { name: 'ASSET_CREATE', category: 'ASSET', description: 'Can draft new digital assets' },
    { name: 'ASSET_READ', category: 'ASSET', description: 'Can view digital assets and metadata' },
    { name: 'ASSET_MINT', category: 'ASSET', description: 'Can anchor and mint digital assets on Aptos blockchain' },
    { name: 'ASSET_ASSIGN', category: 'ASSET', description: 'Can assign asset ownership to an identity' },
    { name: 'ASSET_TRANSFER', category: 'ASSET', description: 'Can transfer digital asset ownership' },
    { name: 'ASSET_REVOKE', category: 'ASSET', description: 'Can revoke or invalidate digital assets' },
    { name: 'AUDIT_READ', category: 'AUDIT', description: 'Can query the system and blockchain audit trail' },
    { name: 'VERIFICATION_READ', category: 'VERIFICATION', description: 'Can execute on-chain cryptographic asset verification' },
  ];

  const createdPermissions = new Map<string, string>();
  for (const perm of permissionsData) {
    const created = await prisma.permission.create({
      data: perm,
    });
    createdPermissions.set(perm.name, created.id);
  }
  console.log(`✅ Created ${createdPermissions.size} permissions.`);

  const testOrg = await prisma.organization.create({
    data: {
      name: 'Authentra Enterprise Corp',
      slug: 'authentra-enterprise',
      description: 'Primary root organization for security operations and digital asset governance',
    },
  });
  console.log(`✅ Created Organization: ${testOrg.name}`);

  const rolesDef = [
    {
      name: 'ADMIN',
      description: 'Full administrative access across all organization assets, roles, and audits',
      isSystem: true,
      permissions: Array.from(createdPermissions.keys()),
    },
    {
      name: 'MANAGER',
      description: 'Asset lifecycle management and role assignments',
      isSystem: true,
      permissions: [
        'IDENTITY_READ',
        'ROLE_ASSIGN',
        'ASSET_CREATE',
        'ASSET_READ',
        'ASSET_MINT',
        'ASSET_ASSIGN',
        'ASSET_TRANSFER',
        'VERIFICATION_READ',
      ],
    },
    {
      name: 'AUDITOR',
      description: 'Read-only access to audit trail, assets, and verification',
      isSystem: true,
      permissions: ['IDENTITY_READ', 'ASSET_READ', 'AUDIT_READ', 'VERIFICATION_READ'],
    },
    {
      name: 'USER',
      description: 'Standard user with asset reading and personal verification capabilities',
      isSystem: true,
      permissions: ['IDENTITY_READ', 'ASSET_READ', 'VERIFICATION_READ'],
    },
  ];

  const createdRoles = new Map<string, string>();
  for (const r of rolesDef) {
    // system roles global rakho (organizationId: null) taaki naye orgs ko bhi dikhe
    const roleRecord = await prisma.role.create({
      data: {
        name: r.name,
        description: r.description,
        isSystem: r.isSystem,
        organizationId: null,
      },
    });
    createdRoles.set(r.name, roleRecord.id);

    for (const permName of r.permissions) {
      const permId = createdPermissions.get(permName);
      if (permId) {
        await prisma.rolePermission.create({
          data: {
            roleId: roleRecord.id,
            permissionId: permId,
          },
        });
      }
    }
  }
  console.log(`✅ Created ${createdRoles.size} roles and configured permission maps.`);

  // credentials hardcoded nahi rakhne, seed ke liye .env se hi uthao
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  const managerEmail = process.env.SEED_MANAGER_EMAIL?.trim().toLowerCase();
  const managerPassword = process.env.SEED_MANAGER_PASSWORD;

  if (!adminEmail || !adminPassword || !managerEmail || !managerPassword) {
    throw new Error(
      'Missing SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, SEED_MANAGER_EMAIL, or SEED_MANAGER_PASSWORD in .env'
    );
  }

  const [adminPasswordHash, managerPasswordHash] = await Promise.all([
    hashSeedPassword(adminPassword),
    hashSeedPassword(managerPassword),
  ]);

  const adminUser = await prisma.user.create({
    data: {
      email: adminEmail,
      passwordHash: adminPasswordHash,
      firstName: 'Chief',
      lastName: 'Security Officer',
      status: UserStatus.ACTIVE,
      organizationId: testOrg.id,
    },
  });

  await prisma.userRole.create({
    data: {
      userId: adminUser.id,
      roleId: createdRoles.get('ADMIN')!,
    },
  });

  const adminIdentity = await prisma.identity.create({
    data: {
      did: `did:authentra:${adminUser.id.substring(0, 16)}`,
      walletAddress: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
      status: IdentityStatus.ACTIVE,
      verificationStatus: VerificationStatus.VERIFIED,
      userId: adminUser.id,
    },
  });

  const managerUser = await prisma.user.create({
    data: {
      email: managerEmail,
      passwordHash: managerPasswordHash,
      firstName: 'Asset',
      lastName: 'Manager',
      status: UserStatus.ACTIVE,
      organizationId: testOrg.id,
    },
  });

  await prisma.userRole.create({
    data: {
      userId: managerUser.id,
      roleId: createdRoles.get('MANAGER')!,
    },
  });

  await prisma.identity.create({
    data: {
      did: `did:authentra:${managerUser.id.substring(0, 16)}`,
      walletAddress: '0x2234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
      status: IdentityStatus.ACTIVE,
      verificationStatus: VerificationStatus.VERIFIED,
      userId: managerUser.id,
    },
  });

  console.log('✅ Created Admin and Manager accounts with salted Argon2id hashes and DID identities.');

  const sampleAsset = await prisma.asset.create({
    data: {
      name: 'Enterprise Security Master Certificate',
      description: 'Root cryptographic access authorization asset issued by Authentra Governance',
      assetType: 'CERTIFICATE',
      status: 'ACTIVE',
      organizationId: testOrg.id,
      currentOwnerId: adminIdentity.id,
      metadata: {
        securityLevel: 'TIER_1',
        complianceStandard: 'ISO-27001',
        algorithm: 'Ed25519',
      },
    },
  });

  await prisma.assetOwnership.create({
    data: {
      assetId: sampleAsset.id,
      identityId: adminIdentity.id,
      status: 'ACTIVE',
      notes: 'Initial asset genesis assignment to Administrator',
    },
  });

  await prisma.auditEvent.create({
    data: {
      action: 'SYSTEM_INITIALIZATION',
      entity: 'ORGANIZATION',
      entityId: testOrg.id,
      actorId: adminUser.id,
      metadata: {
        event: 'Genesis organization, roles, and admin identity seeded.',
      },
    },
  });

  console.log('✅ Seed completed successfully! 🎉');
  console.log(`   Admin:   ${adminEmail}`);
  console.log(`   Manager: ${managerEmail}`);
}

main()
  .catch((e) => {
    console.error('❌ Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
