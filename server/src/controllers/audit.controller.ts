import { Request, Response, NextFunction } from 'express';
import { auditService } from '../services/audit.service.js';

export class AuditController {
  async getAuditLogs(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const organizationId = req.user!.organizationId;
      const { action, entity, actorId, startDate, endDate, page, limit } = req.query;

      const parsedPage = page ? parseInt(String(page), 10) : 1;
      const parsedLimit = limit ? parseInt(String(limit), 10) : 25;

      const results = await auditService.getAuditLogs(organizationId, {
        action: action ? String(action) : undefined,
        entity: entity ? String(entity) : undefined,
        actorId: actorId ? String(actorId) : undefined,
        startDate: startDate ? String(startDate) : undefined,
        endDate: endDate ? String(endDate) : undefined,
        page: parsedPage,
        limit: parsedLimit,
      });

      res.status(200).json({
        success: true,
        data: results,
      });
    } catch (error: any) {
      if (error?.statusCode) {
        res.status(error.statusCode).json({
          success: false,
          error: {
            code: error.code || 'INVALID_QUERY',
            message: error.message,
          },
        });
        return;
      }
      next(error);
    }
  }

  async getAuditMetadata(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const metadata = await auditService.getAuditMetadata(req.user!.organizationId);
      res.status(200).json({
        success: true,
        data: metadata,
      });
    } catch (error) {
      next(error);
    }
  }
}

export const auditController = new AuditController();
