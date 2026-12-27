import { prisma } from '../config/db.js';
import { blockchainService } from './blockchain.service.js';

export interface IndexingResult {
  syncedEventsCount: number;
  newTransactionsIndexed: number;
  skippedDuplicates: number;
  latestBlockHeight: string | null;
  ledgerVersion: string | null;
  network: string;
  syncedAt: string;
}

export class IndexerService {
  async syncBlockchainEvents(): Promise<IndexingResult> {
    const syncedAt = new Date().toISOString();
    const network = blockchainService.getNetwork();
    const moduleAddress = blockchainService.getModuleAddress();

    let latestBlockHeight: string | null = null;
    let ledgerVersion: string | null = null;

    try {
      const ledger = await blockchainService.getLedgerInfo();
      latestBlockHeight = ledger?.block_height || null;
      ledgerVersion = ledger?.ledger_version || null;
    } catch {
      // node thodi der down ho toh bhi baaki sync try karte hain
    }

    let newTransactionsIndexed = 0;
    let skippedDuplicates = 0;
    let syncedEventsCount = 0;

    if (!moduleAddress) {
      return {
        syncedEventsCount: 0,
        newTransactionsIndexed: 0,
        skippedDuplicates: 0,
        latestBlockHeight,
        ledgerVersion,
        network,
        syncedAt,
      };
    }

    const onChainTxs = await blockchainService.getAccountTransactions(moduleAddress, 50);

    for (const tx of onChainTxs) {
      if (tx.type !== 'user_transaction' || !tx.hash) continue;

      const payloadFunction = tx.payload?.function || '';
      if (!payloadFunction.startsWith(`${moduleAddress}::`)) continue;

      const txHash = tx.hash;
      const gasUsed = tx.gas_used ? BigInt(tx.gas_used) : null;
      const blockHeight = tx.block_height ? BigInt(tx.block_height) : null;
      const senderAddress = tx.sender || moduleAddress;

      const existingTx = await prisma.blockchainTransaction.findUnique({
        where: { txHash },
      });

      let txRecord = existingTx;

      if (!existingTx) {
        let txType: any = null;

        if (payloadFunction.includes('register_identity')) {
          txType = 'IDENTITY_REGISTRATION';
        } else if (payloadFunction.includes('assign_role')) {
          txType = 'ROLE_ASSIGNMENT';
        } else if (payloadFunction.includes('revoke_role')) {
          txType = 'ROLE_REVOCATION';
        } else if (payloadFunction.includes('mint_asset')) {
          txType = 'ASSET_MINT';
        } else if (payloadFunction.includes('assign_asset')) {
          txType = 'ASSET_ASSIGNMENT';
        } else if (payloadFunction.includes('transfer_asset')) {
          txType = 'ASSET_TRANSFER';
        } else if (payloadFunction.includes('revoke_asset')) {
          txType = 'ASSET_REVOCATION';
        }

        if (!txType) continue;

        // aptos timestamp microseconds me hota hai, JS Date ko ms chahiye
        const submittedMs = Number(tx.timestamp || Date.now() * 1000) / 1000;
        txRecord = await prisma.blockchainTransaction.create({
          data: {
            txHash,
            txType,
            status: tx.success ? 'CONFIRMED' : 'FAILED',
            blockHeight,
            gasUsed,
            senderAddress,
            submittedAt: new Date(submittedMs),
            confirmedAt: new Date(),
          },
        });
        newTransactionsIndexed++;
      } else {
        skippedDuplicates++;
      }

      if (Array.isArray(tx.events) && txRecord) {
        const existingEvents = await prisma.auditEvent.findMany({
          where: { transactionId: txRecord.id },
          select: { metadata: true },
        });
        const indexedKeys = new Set(
          existingEvents.map((e) => {
            const meta = (e.metadata as Record<string, unknown> | null) || {};
            return `${meta.eventIndex ?? ''}:${meta.eventType ?? ''}`;
          })
        );

        for (let idx = 0; idx < tx.events.length; idx++) {
          const evt = tx.events[idx];
          const eventType = evt.type || '';
          if (!eventType.includes(moduleAddress) && !eventType.includes('authentra')) continue;

          const dedupKey = `${idx}:${eventType}`;
          if (indexedKeys.has(dedupKey)) continue;

          let action = 'ONCHAIN_EVENT';
          let entity = 'BLOCKCHAIN';

          if (eventType.includes('IdentityCreated')) {
            action = 'ONCHAIN_IDENTITY_CREATED';
            entity = 'IDENTITY';
          } else if (eventType.includes('RoleAssigned')) {
            action = 'ONCHAIN_ROLE_ASSIGNED';
            entity = 'USER_ROLE';
          } else if (eventType.includes('AssetMinted')) {
            action = 'ONCHAIN_ASSET_MINTED';
            entity = 'ASSET';
          } else if (eventType.includes('AssetTransferred')) {
            action = 'ONCHAIN_ASSET_TRANSFERRED';
            entity = 'ASSET';
          } else if (eventType.includes('AssetRevoked')) {
            action = 'ONCHAIN_ASSET_REVOKED';
            entity = 'ASSET';
          }

          await prisma.auditEvent.create({
            data: {
              action,
              entity,
              transactionId: txRecord.id,
              metadata: {
                eventIndex: idx,
                eventType,
                eventData: evt.data || {},
                source: `APTOS_${network.toUpperCase()}_INDEXER`,
              },
              createdAt: new Date(),
            },
          });
          syncedEventsCount++;
        }
      }
    }

    return {
      syncedEventsCount,
      newTransactionsIndexed,
      skippedDuplicates,
      latestBlockHeight,
      ledgerVersion,
      network,
      syncedAt,
    };
  }

  async getIndexingStatus() {
    const [totalIndexedTxs, totalOnChainAuditEvents, latestTx] = await Promise.all([
      prisma.blockchainTransaction.count(),
      prisma.auditEvent.count({
        where: {
          action: { startsWith: 'ONCHAIN_' },
        },
      }),
      prisma.blockchainTransaction.findFirst({
        orderBy: { submittedAt: 'desc' },
      }),
    ]);

    let liveLedger = null;
    try {
      liveLedger = await blockchainService.getLedgerInfo();
    } catch {
      liveLedger = null;
    }

    return {
      network: blockchainService.getNetwork(),
      moduleAddress: blockchainService.getModuleAddress(),
      totalIndexedTransactions: totalIndexedTxs,
      totalOnChainEvents: totalOnChainAuditEvents,
      latestIndexedTransaction: latestTx
        ? {
            txHash: latestTx.txHash,
            txType: latestTx.txType,
            status: latestTx.status,
            submittedAt: latestTx.submittedAt,
          }
        : null,
      liveLedger: liveLedger
        ? {
            chainId: liveLedger.chain_id,
            epoch: liveLedger.epoch,
            blockHeight: liveLedger.block_height,
            ledgerVersion: liveLedger.ledger_version,
          }
        : null,
    };
  }
}

export const indexerService = new IndexerService();
