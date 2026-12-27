import { prisma } from '../config/db.js';
import { config } from '../config/index.js';
import { hashMetadata } from '../utils/security.js';
import { blockchainService } from './blockchain.service.js';

export interface AssetActorMeta {
  userId: string;
  organizationId: string;
  ipAddress?: string;
  userAgent?: string;
}

function serviceError(statusCode: number, code: string, message: string) {
  return { statusCode, code, message };
}

export class AssetService {
  private async resolveTargetIdentity(targetIdentityId: string, organizationId: string) {
    const targetIdentity = await prisma.identity.findUnique({
      where: { id: targetIdentityId },
      include: {
        user: { select: { organizationId: true } },
      },
    });

    if (!targetIdentity) {
      throw serviceError(404, 'IDENTITY_NOT_FOUND', 'Target identity not found.');
    }
    if (targetIdentity.user.organizationId !== organizationId) {
      throw serviceError(403, 'FORBIDDEN', 'Target identity belongs to another organization.');
    }
    if (targetIdentity.status !== 'ACTIVE') {
      throw serviceError(400, 'IDENTITY_NOT_ACTIVE', `Target identity is ${targetIdentity.status.toLowerCase()}.`);
    }

    return targetIdentity;
  }

  async createAsset(
    data: { name: string; description?: string; assetType: string; metadata?: Record<string, any> },
    actor: AssetActorMeta
  ) {
    const user = await prisma.user.findUnique({
      where: { id: actor.userId },
      include: { identity: true },
    });

    const asset = await prisma.asset.create({
      data: {
        name: data.name,
        description: data.description || null,
        assetType: data.assetType || 'SECURITY_TOKEN',
        status: 'DRAFT',
        organizationId: actor.organizationId,
        currentOwnerId: user?.identity?.id || null,
        metadata: data.metadata || {},
      },
      include: {
        currentOwner: {
          select: { id: true, did: true, walletAddress: true },
        },
      },
    });

    await prisma.auditEvent.create({
      data: {
        action: 'ASSET_CREATED',
        entity: 'ASSET',
        entityId: asset.id,
        actorId: actor.userId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        metadata: {
          name: asset.name,
          assetNumber: asset.assetNumber,
          status: asset.status,
        },
      },
    });

    return asset;
  }

  async mintAsset(assetId: string, actor: AssetActorMeta) {
    const asset = await prisma.asset.findUnique({
      where: { id: assetId },
      include: { currentOwner: true },
    });

    if (!asset) {
      throw serviceError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }
    if (asset.organizationId !== actor.organizationId) {
      throw serviceError(403, 'FORBIDDEN', 'Unauthorized asset access.');
    }
    if (asset.status !== 'DRAFT') {
      throw serviceError(
        400,
        'INVALID_ASSET_STATUS',
        `Asset cannot be minted from status ${asset.status}. Only DRAFT assets can be minted.`
      );
    }

    const initialOwnerAddress = asset.currentOwner?.walletAddress || '0x0';
    const metadataHash = hashMetadata(asset.metadata as Record<string, unknown>);

    let txHash: string | null = null;
    let blockHeight: bigint | null = null;
    let gasUsed: bigint | null = null;

    if (blockchainService.isSignerConfigured()) {
      try {
        const onChainRes = await blockchainService.executeEntryFunction('asset', 'mint_asset', [
          asset.id,
          asset.name,
          asset.assetType,
          metadataHash,
          initialOwnerAddress,
        ]);
        txHash = onChainRes.txHash;
        blockHeight = onChainRes.blockHeight || null;
        gasUsed = onChainRes.gasUsed || null;
      } catch (chainErr: any) {
        // prod me silently skip mat karna, chain fail hui toh direct error feko
        if (config.env === 'production') {
          throw serviceError(502, 'ONCHAIN_MINT_FAILED', `On-chain asset mint failed: ${chainErr.message || chainErr}`);
        }
        console.warn(`[AssetService] On-chain mint notice: ${chainErr.message}`);
      }
    }

    const now = new Date();

    const updatedAsset = await prisma.$transaction(async (tx) => {
      if (txHash) {
        await tx.blockchainTransaction.create({
          data: {
            txHash,
            txType: 'ASSET_MINT',
            status: 'CONFIRMED',
            blockHeight,
            gasUsed,
            senderAddress: blockchainService.getModuleAddress(),
            assetId: asset.id,
            rawPayload: {
              metadataHash,
              chain: `aptos:${config.blockchain.network}`,
            },
          },
        });
      }

      if (asset.currentOwnerId) {
        await tx.assetOwnership.create({
          data: {
            assetId: asset.id,
            identityId: asset.currentOwnerId,
            status: 'ACTIVE',
            validFrom: now,
            notes: 'Genesis minting ownership',
          },
        });
      }

      const updated = await tx.asset.update({
        where: { id: assetId },
        data: {
          status: 'MINTED',
          updatedAt: now,
        },
        include: {
          currentOwner: {
            select: { id: true, did: true, walletAddress: true },
          },
          ownerships: true,
        },
      });

      await tx.auditEvent.create({
        data: {
          action: 'ASSET_MINTED',
          entity: 'ASSET',
          entityId: asset.id,
          actorId: actor.userId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            name: asset.name,
            assetNumber: asset.assetNumber,
            txHash,
            metadataHash,
          },
        },
      });

      return updated;
    });

    return { asset: updatedAsset, txHash };
  }

  async assignAsset(assetId: string, targetIdentityId: string, notes: string | undefined, actor: AssetActorMeta) {
    const asset = await prisma.asset.findUnique({
      where: { id: assetId },
      include: { currentOwner: true },
    });

    if (!asset) {
      throw serviceError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }
    if (asset.organizationId !== actor.organizationId) {
      throw serviceError(403, 'FORBIDDEN', 'Unauthorized asset access.');
    }
    if (asset.status === 'DRAFT') {
      throw serviceError(400, 'ASSET_NOT_MINTED', 'Asset must be minted before custody can be assigned.');
    }
    if (asset.status === 'REVOKED') {
      throw serviceError(400, 'ASSET_REVOKED', 'Revoked assets cannot be reassigned.');
    }

    const targetIdentity = await this.resolveTargetIdentity(targetIdentityId, actor.organizationId);

    let txHash: string | null = null;
    if (blockchainService.isSignerConfigured()) {
      try {
        const onChainRes = await blockchainService.executeEntryFunction('asset', 'assign_asset', [
          asset.id,
          targetIdentity.walletAddress,
        ]);
        txHash = onChainRes.txHash;
      } catch (err: any) {
        if (config.env === 'production') {
          throw serviceError(502, 'ONCHAIN_ASSIGN_FAILED', `On-chain asset assign failed: ${err.message || err}`);
        }
        console.warn(`[AssetService] On-chain assign notice: ${err.message}`);
      }
    }

    const now = new Date();

    // purana open interval band + naya interval + tx + audit sab ek atomic tx me
    const updatedAsset = await prisma.$transaction(async (tx) => {
      await tx.assetOwnership.updateMany({
        where: {
          assetId: asset.id,
          validTo: null,
        },
        data: {
          validTo: now,
          status: 'TRANSFERRED',
        },
      });

      await tx.assetOwnership.create({
        data: {
          assetId: asset.id,
          identityId: targetIdentity.id,
          status: 'ACTIVE',
          validFrom: now,
          notes: notes || 'Assigned by administrator',
        },
      });

      if (txHash) {
        await tx.blockchainTransaction.create({
          data: {
            txHash,
            txType: 'ASSET_ASSIGNMENT',
            status: 'CONFIRMED',
            senderAddress: blockchainService.getModuleAddress(),
            assetId: asset.id,
          },
        });
      }

      const updated = await tx.asset.update({
        where: { id: assetId },
        data: {
          currentOwnerId: targetIdentity.id,
          status: 'ACTIVE',
          updatedAt: now,
        },
        include: {
          currentOwner: {
            select: { id: true, did: true, walletAddress: true },
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          action: 'ASSET_ASSIGNED',
          entity: 'ASSET',
          entityId: asset.id,
          actorId: actor.userId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            targetIdentityId,
            targetDid: targetIdentity.did,
            txHash,
          },
        },
      });

      return updated;
    });

    return { asset: updatedAsset, txHash };
  }

  async transferAsset(assetId: string, targetIdentityId: string, reason: string, actor: AssetActorMeta) {
    const asset = await prisma.asset.findUnique({
      where: { id: assetId },
      include: { currentOwner: true },
    });

    if (!asset) {
      throw serviceError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }
    if (asset.organizationId !== actor.organizationId) {
      throw serviceError(403, 'FORBIDDEN', 'Unauthorized asset access.');
    }
    if (asset.status === 'DRAFT') {
      throw serviceError(400, 'ASSET_NOT_MINTED', 'Asset must be minted before custody can be transferred.');
    }
    if (asset.status === 'REVOKED') {
      throw serviceError(400, 'ASSET_REVOKED', 'Revoked assets cannot be transferred.');
    }

    const targetIdentity = await this.resolveTargetIdentity(targetIdentityId, actor.organizationId);

    let txHash: string | null = null;
    if (blockchainService.isSignerConfigured()) {
      try {
        const onChainRes = await blockchainService.executeEntryFunction('asset', 'transfer_asset', [
          asset.id,
          targetIdentity.walletAddress,
          reason,
        ]);
        txHash = onChainRes.txHash;
      } catch (err: any) {
        if (config.env === 'production') {
          throw serviceError(502, 'ONCHAIN_TRANSFER_FAILED', `On-chain asset transfer failed: ${err.message || err}`);
        }
        console.warn(`[AssetService] On-chain transfer notice: ${err.message}`);
      }
    }

    const now = new Date();

    const updatedAsset = await prisma.$transaction(async (tx) => {
      await tx.assetOwnership.updateMany({
        where: {
          assetId: asset.id,
          validTo: null,
        },
        data: {
          validTo: now,
          status: 'TRANSFERRED',
        },
      });

      await tx.assetOwnership.create({
        data: {
          assetId: asset.id,
          identityId: targetIdentity.id,
          status: 'ACTIVE',
          validFrom: now,
          notes: reason,
        },
      });

      if (txHash) {
        await tx.blockchainTransaction.create({
          data: {
            txHash,
            txType: 'ASSET_TRANSFER',
            status: 'CONFIRMED',
            senderAddress: blockchainService.getModuleAddress(),
            assetId: asset.id,
          },
        });
      }

      const updated = await tx.asset.update({
        where: { id: assetId },
        data: {
          currentOwnerId: targetIdentity.id,
          status: 'ACTIVE',
          updatedAt: now,
        },
        include: {
          currentOwner: {
            select: { id: true, did: true, walletAddress: true },
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          action: 'ASSET_TRANSFERRED',
          entity: 'ASSET',
          entityId: asset.id,
          actorId: actor.userId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            fromIdentityId: asset.currentOwnerId,
            toIdentityId: targetIdentity.id,
            reason,
            txHash,
          },
        },
      });

      return updated;
    });

    return { asset: updatedAsset, txHash };
  }

  async revokeAsset(assetId: string, reason: string, actor: AssetActorMeta) {
    const asset = await prisma.asset.findUnique({
      where: { id: assetId },
    });

    if (!asset) {
      throw serviceError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }
    if (asset.organizationId !== actor.organizationId) {
      throw serviceError(403, 'FORBIDDEN', 'Unauthorized asset access.');
    }
    if (asset.status === 'REVOKED') {
      throw serviceError(400, 'ASSET_ALREADY_REVOKED', 'Asset is already revoked.');
    }

    let txHash: string | null = null;
    if (blockchainService.isSignerConfigured()) {
      try {
        const onChainRes = await blockchainService.executeEntryFunction('asset', 'revoke_asset', [
          asset.id,
          reason,
        ]);
        txHash = onChainRes.txHash;
      } catch (err: any) {
        if (config.env === 'production') {
          throw serviceError(502, 'ONCHAIN_REVOKE_FAILED', `On-chain asset revoke failed: ${err.message || err}`);
        }
        console.warn(`[AssetService] On-chain revoke notice: ${err.message}`);
      }
    }

    const now = new Date();

    const updatedAsset = await prisma.$transaction(async (tx) => {
      await tx.assetOwnership.updateMany({
        where: {
          assetId: asset.id,
          validTo: null,
        },
        data: {
          validTo: now,
          status: 'REVOKED',
        },
      });

      if (txHash) {
        await tx.blockchainTransaction.create({
          data: {
            txHash,
            txType: 'ASSET_REVOCATION',
            status: 'CONFIRMED',
            senderAddress: blockchainService.getModuleAddress(),
            assetId: asset.id,
          },
        });
      }

      const updated = await tx.asset.update({
        where: { id: assetId },
        data: {
          status: 'REVOKED',
          updatedAt: now,
        },
        include: {
          currentOwner: {
            select: { id: true, did: true, walletAddress: true },
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          action: 'ASSET_REVOKED',
          entity: 'ASSET',
          entityId: asset.id,
          actorId: actor.userId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          metadata: {
            reason,
            txHash,
          },
        },
      });

      return updated;
    });

    return { asset: updatedAsset, txHash };
  }

  async listAssets(organizationId: string) {
    return await prisma.asset.findMany({
      where: { organizationId },
      include: {
        currentOwner: {
          select: {
            id: true,
            did: true,
            walletAddress: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getAssetById(assetId: string, organizationId: string) {
    const asset = await prisma.asset.findUnique({
      where: { id: assetId },
      include: {
        currentOwner: {
          select: {
            id: true,
            did: true,
            walletAddress: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
        transactions: {
          orderBy: { submittedAt: 'desc' },
        },
      },
    });

    if (!asset || asset.organizationId !== organizationId) {
      return null;
    }

    return asset;
  }

  async getOwnershipHistory(assetId: string, organizationId: string) {
    const asset = await prisma.asset.findUnique({
      where: { id: assetId },
      select: { id: true, organizationId: true },
    });

    if (!asset || asset.organizationId !== organizationId) {
      return null;
    }

    return await prisma.assetOwnership.findMany({
      where: { assetId },
      include: {
        identity: {
          select: {
            id: true,
            did: true,
            walletAddress: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
      orderBy: { validFrom: 'desc' },
    });
  }
}

export const assetService = new AssetService();
