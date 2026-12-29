import dotenv from 'dotenv';
dotenv.config({ override: false });
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  connectDatabase,
  getDatabaseStatus,
  getDatabaseUnavailableMessage,
  isDatabaseConnected,
  scheduleDatabaseReconnect,
} from './src/db/index.ts';
import { apiRouter, handleChatRequest } from './src/server/api.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const addOrigin = (raw?: string) => {
    if (!raw) return;
    const trimmed = raw.trim().replace(/\/$/, '');
    if (!trimmed) return;
    try {
      allowed.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed origin entries
    }
  };

  addOrigin(process.env.APP_URL);
  addOrigin(process.env.VITE_APP_URL);
  addOrigin(process.env.RENDER_EXTERNAL_URL);

  const extra = process.env.ALLOWED_ORIGINS || '';
  for (const item of extra.split(',')) {
    addOrigin(item);
  }
  return allowed;
}

async function startServer() {
  const hasMongoUri = Boolean(process.env.MONGODB_URI?.trim());

  if (hasMongoUri) {
    try {
      await connectDatabase();
    } catch {
      const status = getDatabaseStatus();
      if (global._mongooseLastErrorLogged !== status) {
        global._mongooseLastErrorLogged = status;
        console.warn(
          `MongoDB Atlas not connected yet (${status}). ${getDatabaseUnavailableMessage()}`
        );
      }
      if (status !== 'auth_failed') {
        scheduleDatabaseReconnect();
      }
    }
  } else {
    console.warn(
      'MONGODB_URI is not configured yet. Starting server in preview mode; API endpoints will return 503 until MONGODB_URI is set.'
    );
  }

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Required on Render / reverse proxies so protocol and client IP resolve correctly
  app.set('trust proxy', 1);

  // Allow Firebase Google Sign-In popups to communicate back on deployed domains
  app.use((req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const origin = req.headers.origin;
    if (origin) {
      const allowedOrigins = getAllowedOrigins();
      const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
      const proto = ((req.headers['x-forwarded-proto'] as string | undefined) || req.protocol || 'https').split(',')[0].trim();
      const sameOrigin = host ? `${proto}://${host.split(',')[0].trim()}` : '';

      if (origin === sameOrigin || allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Visitor-Id, X-Session-Id, X-Requested-With');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      }
    }

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const emailFlag = (process.env.EMAIL_ENABLED ?? '').trim().toLowerCase();
    const emailEnabled = !(emailFlag === 'false' || emailFlag === '0' || emailFlag === 'no');
    const smtpConfigured = Boolean(
      process.env.SMTP_HOST?.trim() &&
        process.env.SMTP_USER?.trim() &&
        process.env.SMTP_PASS?.trim()
    );

    res.json({
      status: 'ok',
      databaseConfigured: Boolean(process.env.MONGODB_URI?.trim()),
      databaseConnected: isDatabaseConnected(),
      databaseStatus: getDatabaseStatus(),
      firebaseVerificationMode: 'google_public_x509_certs',
      emailMode: emailEnabled && smtpConfigured ? 'smtp_active' : 'console_log',
    });
  });

  // Mount AI Assistant endpoint before MongoDB readiness guard so it works
  // on the Login/Signup pages and even while the database is reconnecting.
  app.post('/api/chat', handleChatRequest);

  // Fail fast with 503 instead of buffering/hanging when MongoDB is not connected
  app.use('/api', (_req, res, next) => {
    if (!isDatabaseConnected()) {
      scheduleDatabaseReconnect();
      return res.status(503).json({
        error: getDatabaseUnavailableMessage(),
        databaseStatus: getDatabaseStatus(),
      });
    }
    next();
  });

  // Mount backend API routes before Vite or static assets
  app.use('/api', apiRouter);

  // Catch unmatched /api routes with JSON 404 instead of SPA HTML
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Elevator Sales CRM server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
