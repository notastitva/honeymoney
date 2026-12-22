import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { handleAiRequest, isAiRateLimited, isOriginAllowed } from './api/ai.ts';
import { getHealthPayload } from './api/health.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json(getHealthPayload());
  });

  app.post('/api/ai', async (req, res) => {
    if (!isOriginAllowed(req.headers)) {
      res.status(403).json({ error: 'Cross-site requests to Trip Assistant are not allowed.' });
      return;
    }
    const clientIp = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (isAiRateLimited(clientIp)) {
      res.status(429).json({ error: 'Too many requests in a minute — please pause briefly and try again.' });
      return;
    }
    const result = await handleAiRequest(req.body);
    res.status(result.status).json(result.body);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Honeymoon Pocket Guide server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
