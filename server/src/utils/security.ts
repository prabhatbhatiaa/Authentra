import crypto from 'crypto';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';

// keys sort karke serialize kar rahe taaki db aur chain ka hash hamesha match kare
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => canonicalJson(item));
    return `[${items.join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function hashMetadata(metadata: Record<string, unknown> | null | undefined): string {
  return crypto.createHash('sha256').update(canonicalJson(metadata || {})).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: config.env === 'test' ? 4096 : 65536,
    timeCost: config.env === 'test' ? 2 : 3,
    parallelism: 1,
  });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export interface AuthTokenPayload {
  userId: string;
  email: string;
  organizationId: string;
  identityId?: string;
  did?: string;
  roles: string[];
  jti?: string;
  exp?: number;
}

// abhi in-memory map chal raha hai, multi-instance me redis pe shift karna padega
const revokedTokens = new Map<string, number>();

function pruneRevokedTokens(): void {
  const now = Date.now();
  for (const [jti, expMs] of revokedTokens.entries()) {
    if (expMs <= now) {
      revokedTokens.delete(jti);
    }
  }
}

export function signToken(payload: AuthTokenPayload): string {
  const jti = payload.jti || crypto.randomUUID();
  return jwt.sign({ ...payload, jti }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn as any,
    issuer: 'authentra-api',
    audience: 'authentra-client',
  });
}

export function verifyToken(token: string): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, config.jwt.secret, {
      issuer: 'authentra-api',
      audience: 'authentra-client',
    }) as AuthTokenPayload;
    if (decoded.jti) {
      pruneRevokedTokens();
      if (revokedTokens.has(decoded.jti)) {
        return null;
      }
    }
    return decoded;
  } catch {
    return null;
  }
}

export function revokeToken(token: string): void {
  const decoded = verifyToken(token);
  if (decoded?.jti) {
    const expMs = decoded.exp ? decoded.exp * 1000 : Date.now() + 7 * 24 * 60 * 60 * 1000;
    revokedTokens.set(decoded.jti, expMs);
  }
}
