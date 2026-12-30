/**
 * Point d'entrée serverless (Vercel) : expose l'application Express de
 * server.ts comme fonction Node. L'initialisation (base de données,
 * migrations, chemin privé Webmaster) est paresseuse et mémoïsée par
 * instance — un cold start la rejoue une seule fois.
 *
 * Prérequis : NEON_DATABASE_URL/DATABASE_URL définie côté Vercel. Les
 * fonctions serverless n'ont pas de système de fichiers persistant :
 * la base PGlite locale n'y est donc pas viable.
 *
 * DIAGNOSTIC TEMPORAIRE (Phase 3, à retirer) : l'import paresseux de
 * server.ts et le statut 200 en cas d'échec permettent d'identifier
 * l'étape fautive au cold start via la réponse JSON de l'endpoint.
 */
import type { Request, Response } from 'express';

type ServerApp = Awaited<ReturnType<(typeof import('../server.ts'))['createApp']>>;

let appPromise: Promise<ServerApp> | null = null;

export default async function handler(req: Request, res: Response): Promise<void> {
  const stageRef = { stage: 'import-server' };
  try {
    const { createApp } = await import('../server.ts');
    stageRef.stage = 'createApp';
    appPromise ??= createApp();
    const app = await appPromise;
    stageRef.stage = 'app-call';
    app(req, res);
  } catch (err) {
    appPromise = null;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[api] échec (${stageRef.stage}) :`, message);
    if (!res.headersSent) {
      res.status(200).json({ probe: 'init-failed', stage: stageRef.stage, error: message });
    }
  }
}
