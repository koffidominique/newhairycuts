/**
 * Point d'entrée serverless (Vercel) : expose l'application Express comme
 * fonction Node. L'initialisation (base de données, migrations, chemin
 * privé Webmaster) est paresseuse et mémoïsée par instance — un cold start
 * la rejoue une seule fois.
 *
 * Prérequis : NEON_DATABASE_URL/DATABASE_URL définie côté Vercel. Les
 * fonctions serverless n'ont pas de système de fichiers persistant :
 * la base PGlite locale n'y est donc pas viable.
 *
 * L'import vise le bundle compilé (`dist-server/server.js`, produit par
 * `npm run build`) et non les sources TypeScript : esbuild y a résolu tous
 * les imports relatifs (y compris ceux sans extension du code `src/`,
 * que le loader ESM de Node refuse), si bien que la fonction se charge
 * quel que soit le mode de traçage de fichiers de l'hébergeur.
 */
import type { Request, Response } from 'express';
import { createApp } from '../dist-server/server.js';

type ServerApp = Awaited<ReturnType<typeof createApp>>;

let appPromise: Promise<ServerApp> | null = null;

export default async function handler(req: Request, res: Response): Promise<void> {
  try {
    appPromise ??= createApp();
    const app = await appPromise;
    app(req, res);
  } catch (err) {
    appPromise = null;
    console.error('[api] initialisation impossible:', err instanceof Error ? err.message : err);
    if (!res.headersSent) {
      res.status(500).json({ ok: false, reason: 'INIT_FAILED' });
    }
  }
}
