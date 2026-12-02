// Un client MCP en mémoire, branché sur creeServeur() de dist/mcp/agentServer.js : les tests appellent les outils comme
// un vrai client, sans processus ni entrée standard. Le navigateur s'ouvre sans fenêtre (AIS_SANS_FENETRE=1).
// Si node_modules, dist/ ou Chromium manquent, `disponible()` le dit, et les tests à navigateur sont sautés avec le
// motif « non éprouvé ».
const fs = require('fs');
const path = require('path');

const racine = path.join(__dirname, '..', '..');
process.env.AIS_SANS_FENETRE = '1';

/** Rend null si tout est là, sinon le motif « non éprouvé ». */
function manque() {
  if (!fs.existsSync(path.join(racine, 'node_modules', '@modelcontextprotocol', 'sdk'))) return 'non éprouvé : node_modules absent';
  if (!fs.existsSync(path.join(racine, 'dist', 'mcp', 'agentServer.js'))) return 'non éprouvé : dist/ absent (compiler d\'abord)';
  require(path.join(racine, 'dist', 'navigateurs.js'));
  const navigateurs = require(path.join(racine, 'scripts', 'navigateurs.js'));
  if (navigateurs.canalNavigateur(racine) === 'chromium' && !navigateurs.chromiumPresent(racine)) return 'non éprouvé : navigateur absent';
  return null;
}

/** Crée un serveur et un client reliés en mémoire ; rend { client, serveur, pilote, appelle(outil, args, options), ferme() }. */
async function clientEnMemoire() {
  const { creeServeur } = require(path.join(racine, 'dist', 'mcp', 'agentServer.js'));
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  const serveur = creeServeur();
  const [cote_client, cote_serveur] = InMemoryTransport.createLinkedPair();
  await serveur.connect(cote_serveur);
  const client = new Client({ name: 'tests', version: '0' }, { capabilities: {} });
  await client.connect(cote_client);

  /**
   * Appelle un outil ; rend { erreur: bool, donnees (JSON du premier texte, ou le texte), contenu, duree }.
   * options : { signal, timeout, onprogress }.
   */
  async function appelle(outil, args = {}, options = {}) {
    const debut = Date.now();
    const r = await client.callTool({ name: outil, arguments: args }, undefined, { timeout: options.timeout ?? 60000, ...options });
    const texte = (r.content || []).find((c) => c.type === 'text');
    let donnees = texte ? texte.text : null;
    try { donnees = JSON.parse(donnees); } catch { /* texte brut */ }
    return { erreur: !!r.isError, donnees, contenu: r.content, duree: Date.now() - debut };
  }

  async function ferme() {
    await serveur.pilote.session.ferme().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
  return { client, serveur, pilote: serveur.pilote, appelle, ferme };
}

module.exports = { manque, clientEnMemoire, racine };
