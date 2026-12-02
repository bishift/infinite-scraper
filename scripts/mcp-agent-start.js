// Lanceur du serveur MCP d'Infinite Scrapper, pour tout client MCP (application Claude, VS Code, terminal).
// La sortie standard est réservée à JSON-RPC : tout ce que ce lanceur écrit part sur la sortie d'erreur.
//  1. Il se place à la racine du dépôt, pour que config.json, sessions/, data/ et output/ se résolvent quel que soit
//     le dossier courant du client.
//  2. Il pose l'emplacement des navigateurs (<dépôt>/.navigateurs, sauf PLAYWRIGHT_BROWSERS_PATH déjà posée) AVANT
//     tout chargement de Playwright.
//  3. Il ne compile que si src/ est plus récent que dist/ (tsc lancé par Node, sortie sur la sortie d'erreur).
//  4. Il télécharge Chromium s'il manque (sortie sur la sortie d'erreur).
//  5. Il charge le serveur dans le même processus (pas de processus enfant qui resterait orphelin sous Windows).
const path = require('path');
const racine = path.resolve(__dirname, '..');
process.chdir(racine);

const navigateurs = require('./navigateurs.js');
navigateurs.poseEmplacement(racine);

if (navigateurs.compilationPerimee(racine)) {
  const code = require('./compile.js').compile(racine);
  if (code !== 0) {
    console.error('[mcp-agent-start] La compilation a échoué (code ' + code + ') : le serveur MCP ne peut pas démarrer.');
    process.exit(1);
  }
}

// AIS_SANS_TELECHARGEMENT : tests et postes hors ligne ; le lancement du navigateur dira alors ce qui manque.
if (!process.env.AIS_SANS_TELECHARGEMENT && navigateurs.canalNavigateur(racine) === 'chromium') {
  const r = navigateurs.installeSiManque(racine);
  if (r.telecharge && !r.present) console.error('[mcp-agent-start] Le téléchargement de Chromium a échoué : agent_open dira comment corriger.');
}

require(path.join(racine, 'dist', 'mcp', 'agentServer.js')).demarre().catch((err) => {
  console.error('[mcp-agent-start] Erreur fatale :', err);
  process.exit(1);
});
