import { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/db.js';
import { verifyToken, AuthTokenPayload } from '../utils/security.js';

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
      try {
        return decodeURIComponent(pair.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    let bearerToken: string | null = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      bearerToken = authHeader.split(' ')[1];
    }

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

    // yaha pe active status check zaruri hai warna suspended user purane token se ghus jayega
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
