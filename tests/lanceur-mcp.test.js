// Le lanceur du serveur MCP (scripts/mcp-agent-start.js), lancé comme un client MCP le lance : depuis un autre dossier
// que le dépôt, sans PLAYWRIGHT_BROWSERS_PATH. Il doit répondre à initialize puis à tools/list, et sa sortie standard
// ne doit porter que du JSON-RPC (une ligne de journal ou de compilation y casserait le protocole).
// Demande node_modules et dist/ ; aucun navigateur n'est lancé, aucun réseau.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const racine = path.join(__dirname, '..');

function attendsReponses(enfant, ids, delaiMs) {
  return new Promise((resolve, reject) => {
    const lignes = [];
    const recues = new Map();
    let reste = '';
    const minuteur = setTimeout(() => reject(new Error(`pas de réponse en ${delaiMs} ms ; sortie : ${lignes.join('\n')}`)), delaiMs);
    enfant.stdout.on('data', (morceau) => {
      reste += morceau.toString('utf8');
      let i;
      while ((i = reste.indexOf('\n')) >= 0) {
        const ligne = reste.slice(0, i).replace(/\r$/, '');
        reste = reste.slice(i + 1);
        if (!ligne) continue;
        lignes.push(ligne);
        let msg;
        try { msg = JSON.parse(ligne); } catch { clearTimeout(minuteur); reject(new Error(`ligne qui n'est pas du JSON sur la sortie standard : ${ligne}`)); return; }
        if (msg.id !== undefined) recues.set(msg.id, msg);
        if (ids.every((id) => recues.has(id))) { clearTimeout(minuteur); resolve({ recues, lignes }); }
      }
    });
    enfant.on('exit', (code) => { clearTimeout(minuteur); reject(new Error(`le serveur s'est arrêté (code ${code}) ; sortie : ${lignes.join('\n')}`)); });
  });
}

test('lancé depuis un autre dossier, le serveur MCP répond à initialize et tools/list, et sa sortie standard ne porte que du JSON-RPC', async (t) => {
  if (!fs.existsSync(path.join(racine, 'node_modules', '@modelcontextprotocol', 'sdk'))) { t.skip('non éprouvé : node_modules absent'); return; }
  const ailleurs = fs.mkdtempSync(path.join(os.tmpdir(), 'ais-client-'));
  const env = { ...process.env, AIS_SANS_TELECHARGEMENT: '1' };
  delete env.PLAYWRIGHT_BROWSERS_PATH;
  const enfant = spawn(process.execPath, [path.join(racine, 'scripts', 'mcp-agent-start.js')], { cwd: ailleurs, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let erreurs = '';
  enfant.stderr.on('data', (d) => { erreurs += d; });
  t.after(() => { enfant.kill(); fs.rmSync(ailleurs, { recursive: true, force: true }); });

  const envoie = (msg) => enfant.stdin.write(JSON.stringify(msg) + '\n');
  const debut = Date.now();
  const attente = attendsReponses(enfant, [1, 2], 60000);
  envoie({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'essai', version: '0' } } });
  envoie({ jsonrpc: '2.0', method: 'notifications/initialized' });
  envoie({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const { recues } = await attente.catch((e) => { throw new Error(`${e.message}\nsortie d'erreur : ${erreurs}`); });
  const duree = Date.now() - debut;
  assert.ok(recues.get(1).result && recues.get(1).result.serverInfo, 'initialize sans serverInfo');
  const outils = recues.get(2).result.tools.map((o) => o.name);
  assert.ok(outils.includes('agent_open'), 'agent_open absent de tools/list');
  t.diagnostic(`réponse à initialize et tools/list en ${duree} ms`);
});
