import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import type { HairyCutDatabase } from './src/types/domain.ts';
import {
  checkNeonHealth,
  getNeonSummary,
  isNeonConfigured,
  loadNeonState,
  saveNeonState,
} from './server/neonDb.ts';
import {
  checkAuthRateLimit,
  claimInitialAdmin,
  getAdminAuthStatus,
  loginAdmin,
  resetAuthRateLimit,
  revokeBearerSession,
  verifyBearerSession,
  verifyPrivateAdminRoute,
} from './server/auth.ts';

const authCredentialsSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
});

const verifyRouteSchema = z.object({
  path: z.string().min(1).max(200),
});

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const statePayloadSchema = z.object({
  users: z.array(z.record(z.string(), z.unknown())),
  organizations: z.array(z.record(z.string(), z.unknown())),
  establishments: z.array(z.record(z.string(), z.unknown())),
  staff: z.array(z.record(z.string(), z.unknown())),
  services: z.array(z.record(z.string(), z.unknown())),
  products: z.array(z.record(z.string(), z.unknown())),
  inventoryMovements: z.array(z.record(z.string(), z.unknown())),
  customers: z.array(z.record(z.string(), z.unknown())),
  seats: z.array(z.record(z.string(), z.unknown())),
  tickets: z.array(z.record(z.string(), z.unknown())),
  bookings: z.array(z.record(z.string(), z.unknown())),
  expenses: z.array(z.record(z.string(), z.unknown())),
  commissions: z.array(z.record(z.string(), z.unknown())),
  cashClosings: z.array(z.record(z.string(), z.unknown())),
  orders: z.array(z.record(z.string(), z.unknown())),
  plans: z.array(z.record(z.string(), z.unknown())),
  paymentRequests: z.array(z.record(z.string(), z.unknown())),
  supportTickets: z.array(z.record(z.string(), z.unknown())),
  auditLogs: z.array(z.record(z.string(), z.unknown())),
  notifications: z.array(z.record(z.string(), z.unknown())),
  platformSettings: z.record(z.string(), z.unknown()),
  idempotencyKeys: z.array(z.string()),
  cashSessionOpenByEst: z.record(z.string(), z.unknown()),
  cms: z.record(z.string(), z.unknown()).optional(),
  customerPreferences: z.record(z.string(), z.unknown()).optional(),
});

function isSameOriginOrCustomHeader(req: express.Request): boolean {
  const customHeader = req.get('x-requested-with');
  if (customHeader === 'hairycut-app') return true;
  const origin = req.get('origin');
  const host = req.get('x-forwarded-host') || req.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      const health = await checkNeonHealth();
      res.status(200).json({ ok: true, ...health });
    } catch {
      res.status(200).json({
        ok: true,
        neonConfigured: isNeonConfigured(),
        connected: false,
        tableCount: 0,
        hasState: false,
      });
    }
  });

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    next();
  });

  app.post('/api/auth/verify-route', (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ allowed: false });
      return;
    }
    const clientKey = `route:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) {
      res.status(429).json({ allowed: false });
      return;
    }
    const parsed = verifyRouteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(200).json({ allowed: false });
      return;
    }
    const allowed = verifyPrivateAdminRoute(parsed.data.path);
    if (allowed) {
      resetAuthRateLimit(clientKey);
    }
    res.status(200).json({ allowed });
  });

  app.get('/api/auth/status', async (req, res) => {
    try {
      const authStatus = await getAdminAuthStatus();
      const session = await verifyBearerSession(req.get('authorization'));
      res.status(200).json({
        ...authStatus,
        authenticated: Boolean(session),
        email: session?.email,
        role: session?.role,
      });
    } catch {
      res.status(200).json({
        neonAvailable: false,
        configured: false,
        authenticated: false,
      });
    }
  });

  app.post('/api/auth/claim', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' });
      return;
    }
    const clientKey = `claim:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) {
      res.status(429).json({ ok: false, reason: 'RATE_LIMITED' });
      return;
    }
    const parsed = authCredentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'WEAK_PASSWORD' });
      return;
    }
    try {
      const result = await claimInitialAdmin(parsed.data.email, parsed.data.password);
      if (!result.ok) {
        const statusCode = result.code === 'NEON_UNAVAILABLE' ? 503 : 409;
        res.status(statusCode).json({ ok: false, reason: result.code });
        return;
      }
      resetAuthRateLimit(clientKey);
      res.status(201).json({ ok: true, token: result.token, email: result.email, role: 'super_admin' });
    } catch {
      res.status(503).json({ ok: false, reason: 'NEON_UNAVAILABLE' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' });
      return;
    }
    const clientKey = `login:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) {
      res.status(429).json({ ok: false, reason: 'RATE_LIMITED' });
      return;
    }
    const parsed = authCredentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_CREDENTIALS' });
      return;
    }
    try {
      const result = await loginAdmin(parsed.data.email, parsed.data.password);
      if (!result.ok) {
        const statusCode =
          result.code === 'NEON_UNAVAILABLE' ? 503 : result.code === 'NOT_CONFIGURED' ? 400 : 401;
        res.status(statusCode).json({ ok: false, reason: result.code });
        return;
      }
      resetAuthRateLimit(clientKey);
      res.status(200).json({ ok: true, token: result.token, email: result.email, role: 'super_admin' });
    } catch {
      res.status(503).json({ ok: false, reason: 'NEON_UNAVAILABLE' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' });
      return;
    }
    try {
      await revokeBearerSession(req.get('authorization'));
    } catch {
      // Ignore revocation error on unavailable DB
    }
    res.status(200).json({ ok: true });
  });

  app.get('/api/neon/summary', async (req, res) => {
    const session = await verifyBearerSession(req.get('authorization'));
    if (!session || session.role !== 'super_admin') {
      res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' });
      return;
    }
    if (!isNeonConfigured()) {
      res.status(503).json({ ok: false, reason: 'NEON_NOT_CONFIGURED' });
      return;
    }
    try {
      const summary = await getNeonSummary();
      res.status(200).json({ ok: true, ...summary });
    } catch (err) {
      console.error('[api/neon/summary GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'NEON_UNAVAILABLE' });
    }
  });

  app.get('/api/state', async (_req, res) => {
    if (!isNeonConfigured()) {
      res.status(503).json({ ok: false, reason: 'NEON_NOT_CONFIGURED' });
      return;
    }
    try {
      const { payload, updatedAt } = await loadNeonState();
      res.status(200).json({ ok: true, payload, updatedAt });
    } catch (err) {
      console.error('[api/state GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'NEON_UNAVAILABLE' });
    }
  });

  app.put('/api/state', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' });
      return;
    }
    if (!isNeonConfigured()) {
      res.status(503).json({ ok: false, reason: 'NEON_NOT_CONFIGURED' });
      return;
    }
    const parsed = statePayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD' });
      return;
    }
    try {
      const result = await saveNeonState(parsed.data as unknown as HairyCutDatabase);
      res.status(200).json({ ok: true, updatedAt: result.updatedAt });
    } catch (err) {
      console.error('[api/state PUT] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'NEON_WRITE_FAILED' });
    }
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // Vite 8 client still invokes transport.connect() with hmrPort=24678 even when
    // hmr/ws are false in middlewareMode. Stub only the WS connect call so CSS/module
    // helpers remain intact with zero failing WebSocket errors in the browser.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in server middlewareMode */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.status(200).send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build introuvable.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[hairycut] server listening on http://0.0.0.0:${PORT} (neon=${isNeonConfigured()})`);
  });
}

startServer().catch((err) => {
  console.error('[hairycut] fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
