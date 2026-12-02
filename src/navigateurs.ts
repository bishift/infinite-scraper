// Pose l'emplacement des navigateurs de Playwright AVANT que Playwright ne soit chargé (il lit PLAYWRIGHT_BROWSERS_PATH
// au chargement de son registre). Ce module est le premier import de chaque point d'entrée qui charge Playwright :
// src/cli.ts, src/mcp/agentServer.ts, src/server/etat.ts. La logique vit dans scripts/navigateurs.js, sans dépendance,
// pour servir aussi à start.bat et au lanceur MCP.
import * as path from 'path';

interface OutilNavigateurs {
  poseEmplacement(racine?: string): { dossier: string; origine: 'variable' | 'projet' };
  canalNavigateur(racine?: string): string;
  dossierNavigateurs(racine?: string): string;
}

// dist/navigateurs.js → ../scripts/navigateurs.js
// eslint-disable-next-line @typescript-eslint/no-var-requires
const outil = require(path.join(__dirname, '..', 'scripts', 'navigateurs.js')) as OutilNavigateurs;

export const RACINE_DEPOT = path.resolve(__dirname, '..');
export const emplacement = outil.poseEmplacement(RACINE_DEPOT);
export const canalNavigateur = (): string => outil.canalNavigateur(RACINE_DEPOT);
