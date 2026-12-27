import { prisma } from '../config/db.js';
import { blockchainService } from './blockchain.service.js';

export interface DashboardMetrics {
  identity: {
    totalUsers: number;
    activeIdentities: number;
    verifiedIdentities: number;
  };
  assets: {
    total: number;
    draft: number;
    minted: number;
    active: number;
    transferred: number;
    revoked: number;
  };
  blockchain: {
    network: string;
    moduleAddress: string;
    connected: boolean;
    blockHeight: string | null;
    epoch: string | null;
    totalTransactions: number;
  };
  recentTransactions: Array<{
    txHash: string;
    txType: string;
    status: string;
    blockHeight: string | null;
    submittedAt: string;
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    entity: string;
    actorName: string;
    actorEmail: string;
    createdAt: string;
  }>;
}

export class DashboardService {
  async getMetrics(organizationId: string): Promise<DashboardMetrics> {
    // saari DB queries parallel chala rahe taaki dashboard fast load ho
    const [
      totalUsers,
      activeIdentities,
      verifiedIdentities,
      assetCounts,
      totalTxs,
      recentTxs,
      recentEvents,
    ] = await Promise.all([
      prisma.user.count({ where: { organizationId } }),
      prisma.identity.count({
        where: { user: { organizationId }, status: 'ACTIVE' },
      }),
      prisma.identity.count({
        where: { user: { organizationId }, verificationStatus: 'VERIFIED' },
      }),
      prisma.asset.groupBy({
        by: ['status'],
        where: { organizationId },
        _count: { status: true },
      }),
      prisma.blockchainTransaction.count({
        where: { asset: { organizationId } },
      }),
      prisma.blockchainTransaction.findMany({
        where: { asset: { organizationId } },
        orderBy: { submittedAt: 'desc' },
        take: 5,
      }),
      prisma.auditEvent.findMany({
        where: {
          actor: { organizationId },
        },
        include: {
          actor: {
            select: { firstName: true, lastName: true, email: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 6,
      }),
    ]);

    const assetStats = {
      total: 0,
      draft: 0,
      minted: 0,
      active: 0,
      transferred: 0,
      revoked: 0,
    };

    for (const group of assetCounts) {
      const count = group._count.status;
      assetStats.total += count;
      if (group.status === 'DRAFT') assetStats.draft = count;
      if (group.status === 'MINTED') assetStats.minted = count;
      if (group.status === 'ACTIVE') assetStats.active = count;
      if (group.status === 'TRANSFERRED') assetStats.transferred = count;
      if (group.status === 'REVOKED') assetStats.revoked = count;
    }

    let connected = false;
    let blockHeight: string | null = null;
    let epoch: string | null = null;

    try {
      const ledger = await blockchainService.getLedgerInfo();
      if (ledger) {
        connected = true;
        blockHeight = ledger.block_height;
        epoch = ledger.epoch;
      }
    } catch {
      connected = false;
    }

    return {
      identity: {
        totalUsers,
        activeIdentities,
        verifiedIdentities,
      },
      assets: assetStats,
      blockchain: {
        network: blockchainService.getNetwork(),
        moduleAddress: blockchainService.getModuleAddress(),
        connected,
        blockHeight,
        epoch,
        totalTransactions: totalTxs,
      },
      recentTransactions: recentTxs.map((tx) => ({
        txHash: tx.txHash,
        txType: tx.txType,
        status: tx.status,
        blockHeight: tx.blockHeight ? tx.blockHeight.toString() : null,
        submittedAt: tx.submittedAt.toISOString(),
      })),
      recentActivity: recentEvents.map((evt) => {
        const fullName = evt.actor
          ? [evt.actor.firstName, evt.actor.lastName].filter(Boolean).join(' ').trim()
          : '';
        return {
          id: evt.id,
          action: evt.action,
          entity: evt.entity,
          actorName: evt.actor ? fullName || evt.actor.email : 'System Provisioner',
          actorEmail: evt.actor ? evt.actor.email : 'system@authentra.internal',
          createdAt: evt.createdAt.toISOString(),
        };
      }),
    };
  }
}

export const dashboardService = new DashboardService();
