import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '5000', 10),
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  jwt: {
    secret: process.env.JWT_SECRET || 'authentra_dev_jwt_secret_must_change_in_prod',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },
  databaseUrl: process.env.DATABASE_URL || '',
  blockchain: {
    network: process.env.APTOS_NETWORK || 'testnet',
    nodeUrl: process.env.APTOS_NODE_URL || 'https://fullnode.testnet.aptoslabs.com/v1',
    indexerUrl: process.env.APTOS_INDEXER_URL || 'https://api.testnet.aptoslabs.com/v1/graphql',
    moduleAddress: process.env.APTOS_MODULE_ADDRESS || '',
    privateKey: process.env.APTOS_PRIVATE_KEY || '',
  },
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10),
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100', 10),
  },
};

const DEFAULT_SECRETS = new Set([
  'authentra_dev_jwt_secret_must_change_in_prod',
  'authentra_super_secret_jwt_key_change_in_production_min32chars',
]);

// prod me default secret ya missing env ke saath boot nahi hone dena
if (config.env === 'production') {
  const issues: string[] = [];
  if (!config.databaseUrl) issues.push('DATABASE_URL is required');
  if (!config.jwt.secret || config.jwt.secret.length < 32 || DEFAULT_SECRETS.has(config.jwt.secret)) {
    issues.push('JWT_SECRET must be set to a strong non-default value (min 32 chars)');
  }
  if (!config.clientUrl) issues.push('CLIENT_URL is required');
  if (issues.length > 0) {
    throw new Error(`[Config] Invalid production environment configuration: ${issues.join('; ')}`);
  }
}
