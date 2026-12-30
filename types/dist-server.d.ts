/**
 * Déclaration du bundle serveur compilé (`dist-server/server.js`, généré
 * par `npm run build:server`, ignoré par Git). Elle permet à
 * `api/index.ts` d'importer le bundle produit tout en gardant un
 * `npm run typecheck` vert sur un clone frais (avant le premier build).
 * Quand le bundle existe, ses types réels sont utilisés.
 */
declare module '../dist-server/*.js' {
  import type { Express } from 'express';

  export function createApp(): Promise<Express>;
}
