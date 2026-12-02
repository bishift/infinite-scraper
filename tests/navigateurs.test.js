// L'emplacement des navigateurs (scripts/navigateurs.js, src/navigateurs.ts). Sous le paquet MSIX de l'application
// Claude, un Chromium rangé dans AppData\Local ne démarre pas : le projet range donc ses navigateurs dans
// <dépôt>/.navigateurs, et cet emplacement doit être posé AVANT que Playwright ne soit chargé.
// Les trois premiers tests tournent sans node_modules ; le quatrième demande Playwright et dist/, sans navigateur ni réseau.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { poseEmplacement, dossierNavigateurs, canalNavigateur } = require('../scripts/navigateurs.js');

const racine = path.join(__dirname, '..');

test('une variable PLAYWRIGHT_BROWSERS_PATH déjà posée est respectée', () => {
  const env = { PLAYWRIGHT_BROWSERS_PATH: 'D:\\ailleurs' };
  assert.deepStrictEqual(poseEmplacement(racine, env), { dossier: 'D:\\ailleurs', origine: 'variable' });
  assert.strictEqual(env.PLAYWRIGHT_BROWSERS_PATH, 'D:\\ailleurs');
});

test('sans la variable, le dossier du projet est posé : <dépôt>/.navigateurs', () => {
  const env = {};
  const r = poseEmplacement(racine, env);
  assert.strictEqual(r.origine, 'projet');
  assert.strictEqual(env.PLAYWRIGHT_BROWSERS_PATH, path.resolve(racine, '.navigateurs'));
});

test('config.json règle le dossier et le canal ; AIS_CANAL remplace le canal', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ais-nav-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ navigateurs: { dossier: 'nav', canal: 'msedge' } }));
  assert.strictEqual(dossierNavigateurs(d), path.join(d, 'nav'));
  assert.strictEqual(canalNavigateur(d, {}), 'msedge');
  assert.strictEqual(canalNavigateur(d, { AIS_CANAL: 'chrome' }), 'chrome');
  assert.strictEqual(canalNavigateur(fs.mkdtempSync(path.join(os.tmpdir(), 'ais-nav-')), {}), 'chromium');
});

test('un processus qui charge dist/navigateurs.js puis Playwright cherche Chromium sous <dépôt>/.navigateurs', (t) => {
  if (!fs.existsSync(path.join(racine, 'node_modules', 'playwright')) || !fs.existsSync(path.join(racine, 'dist', 'navigateurs.js'))) {
    t.skip('non éprouvé : node_modules ou dist/ absent');
    return;
  }
  const env = { ...process.env };
  delete env.PLAYWRIGHT_BROWSERS_PATH;
  const code = "require('./dist/navigateurs.js'); process.stdout.write(require('playwright').chromium.executablePath())";
  const r = spawnSync(process.execPath, ['-e', code], { cwd: racine, env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.stdout.startsWith(path.resolve(racine, '.navigateurs')), `chemin obtenu : ${r.stdout}`);
});

// La classe du défaut : un fichier qui charge Playwright avant que l'emplacement ne soit posé ferait chercher les
// navigateurs sous AppData\Local, où ils ne démarrent pas sous le paquet MSIX.
test('invariant : chaque point d entrée importe navigateurs en premier, et tout fichier qui charge Playwright en valeur l a importé avant', () => {
  const fautes = [];
  const fichiers = [];
  (function parcourir(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else if (e.name.endsWith('.ts')) fichiers.push(p);
    }
  })(path.join(racine, 'src'));
  for (const f of fichiers) {
    const rel = path.relative(racine, f).split(path.sep).join('/');
    if (rel === 'src/navigateurs.ts') continue;
    const lignes = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    const imports = lignes.map((l, i) => ({ l, i })).filter(({ l }) => /^import\s/.test(l));
    const iNav = lignes.findIndex((l) => /^import .*navigateurs\.js['"]/.test(l));
    const entree = /^#!/.test(lignes[0]) || lignes.some((l) => /require\.main === module/.test(l));
    if (entree && (!imports.length || imports[0].i !== iNav)) fautes.push(`${rel} : point d'entrée dont le premier import n'est pas navigateurs`);
    lignes.forEach((l, i) => {
      const valeur = (/^import\s+(?!type\b).*from ['"]playwright['"]/.test(l)) || /require\(['"]playwright['"]\)/.test(l);
      if (valeur && (iNav < 0 || iNav > i)) fautes.push(`${rel}:${i + 1} charge Playwright sans avoir importé navigateurs avant`);
      if (/\b(chromium|firefox|webkit)\.(launch|launchPersistentContext)\(/.test(l) && rel !== 'src/browser/launcher.ts') fautes.push(`${rel}:${i + 1} lance un navigateur hors de launcher.ts`);
    });
  }
  assert.deepStrictEqual(fautes, []);
  // Les deux points d'entrée connus doivent être reconnus comme tels, sinon l'invariant ne regarderait rien.
  for (const f of ['src/cli.ts', 'src/mcp/agentServer.ts']) {
    const l = fs.readFileSync(path.join(racine, f), 'utf8');
    assert.ok(/^#!/.test(l) || /require\.main === module/.test(l), `${f} n'est plus reconnu comme point d'entrée`);
  }
});
