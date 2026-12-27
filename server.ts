import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { connectDatabase, isDatabaseConnected } from './src/db/index.ts';
import { apiRouter } from './src/server/api.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const hasMongoUri = Boolean(process.env.MONGODB_URI?.trim());

  if (hasMongoUri) {
    try {
      await connectDatabase();
    } catch (err) {
      if (process.env.NODE_ENV === 'production') {
        throw err;
      }
      console.error(
        'MongoDB Atlas connection failed during startup. Server will start with API database routes returning 503 until connected:',
        err instanceof Error ? err.message : err
      );
    }
  } else {
    console.warn(
      'MONGODB_URI is not configured yet. Starting server in preview mode; API endpoints will return 503 until MONGODB_URI is set.'
    );
  }

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      databaseConfigured: Boolean(process.env.MONGODB_URI?.trim()),
      databaseConnected: isDatabaseConnected(),
    });
  });

  // Fail fast with 503 instead of buffering/hanging when MongoDB is not connected
  app.use('/api', (_req, res, next) => {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error:
          'Database is not connected. Please set MONGODB_URI to your MongoDB Atlas connection string and restart the server.',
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
