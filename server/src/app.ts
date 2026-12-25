import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config } from './config/index.js';
import { prisma } from './config/db.js';

const app = express();
app.set('trust proxy', 1);


// Security Middleware
app.use(helmet());
app.use(cors({
  origin: config.clientUrl,
  credentials: true,
}));

// Rate Limiting
const limiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests from this IP, please try again later.',
    },
  },
});
app.use('/api', limiter);

// Body Parsers
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Health / Status Check Endpoint with DB probe
app.get('/api/health', async (req: Request, res: Response) => {
  try {
    if (config.env === 'production') {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({
        status: 'healthy',
        service: 'Authentra API Engine',
        version: '1.0.0',
        environment: config.env,
        database: {
          connected: true,
        },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const [userCount, orgCount, assetCount] = await Promise.all([
      prisma.user.count(),
      prisma.organization.count(),
      prisma.asset.count(),
    ]);

    res.status(200).json({
      status: 'healthy',
      service: 'Authentra API Engine',
      version: '1.0.0',
      environment: config.env,
      database: {
        connected: true,
        provider: 'PostgreSQL (Neon)',
        counts: {
          organizations: orgCount,
          users: userCount,
          assets: assetCount,
        },
      },
      timestamp: new Date().toISOString(),
    });
  } catch (dbErr: any) {
    res.status(503).json({
      status: 'degraded',
      service: 'Authentra API Engine',
      database: {
        connected: false,
        error: config.env === 'production' ? 'Database unavailable' : dbErr.message,
      },
      timestamp: new Date().toISOString(),
    });
  }
});

// Mount Routes
import authRoutes from './routes/auth.routes.js';
import identityRoutes from './routes/identity.routes.js';
import assetRoutes from './routes/asset.routes.js';
import adminRoutes from './routes/admin.routes.js';
import blockchainRoutes from './routes/blockchain.routes.js';
import verificationRoutes from './routes/verification.routes.js';
import auditRoutes from './routes/audit.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';

app.use('/api/auth', authRoutes);
app.use('/api/identity', identityRoutes);
app.use('/api/assets', assetRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/blockchain', blockchainRoutes);
app.use('/api/verification', verificationRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/dashboard', dashboardRoutes);





// Centralized 404 Handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found.`,
    },
  });
});

// Centralized Error Handling Middleware
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error('[Unhandled Server Error]:', err);
  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: config.env === 'production' ? 'An internal error occurred.' : err.message,
    },
  });
});

if (process.env.NODE_ENV !== 'test') {
  app.listen(config.port, () => {
    console.log(`[Authentra API] Server running in ${config.env} mode on port ${config.port}`);
    console.log(`[Authentra API] Health check at http://localhost:${config.port}/api/health`);
  });
}

export default app;
