import { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/db.js';
import { verifyToken, AuthTokenPayload } from '../utils/security.js';

// Extend Express Request interface to carry authenticated user context
declare global {
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
      authToken?: string;
    }
  }
}

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}

// Verify Bearer JWT or HttpOnly cookie, check active user status, and attach payload
export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const cookieToken = readCookie(req.headers.cookie, 'authentra_token');
    const token = bearerToken || cookieToken;

    if (!token) {
      res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication token missing or invalid format.',
        },
      });
      return;
    }

    const payload = verifyToken(token);

    if (!payload) {
      res.status(401).json({
        success: false,
        error: {
          code: 'INVALID_TOKEN',
          message: 'Session token has expired or is invalid.',
        },
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { status: true },
    });

    if (!user || user.status !== 'ACTIVE') {
      res.status(403).json({
        success: false,
        error: {
          code: 'ACCOUNT_INACTIVE',
          message: 'Account is suspended or inactive.',
        },
      });
      return;
    }

    req.user = payload;
    req.authToken = token;
    next();
  } catch (err) {
    next(err);
  }
};
