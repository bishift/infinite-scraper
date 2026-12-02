// Les sélecteurs du serveur MCP (lot 3 : E4, E5, E6, E19) : premier élément visible et description de ce qui a été
// pris, échec rapide avec diagnostic, cadres et shadow DOM, instantané d'accessibilité, messages sans codes ANSI.
// Pages locales, navigateur sans fenêtre ; sans node_modules, dist/ ou Chromium : « non éprouvé ».
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { manque, clientEnMemoire, racine } = require('./aide/client.js');
const { serveurDePages } = require('./aide/pages.js');

const motif = manque();
const SESSION = 'essai-tests';
let pages;
let c;

test.before(async () => {
  pages = await serveurDePages();
  if (!motif) c = await clientEnMemoire();
});
test.after(async () => { await c?.ferme(); await pages?.ferme(); });

const ouvre = (chemin) => c.appelle('agent_open', { url: pages.url(chemin), sessionName: SESSION });
const sansAnsi = (r) => assert.ok(!JSON.stringify(r.donnees).includes('\\u001b['), `code ANSI dans : ${JSON.stringify(r.donnees)}`);

test('erreurs-sans-ansi : traduisErreur retire les codes de couleur et garde la première ligne et le dernier état', (t) => {
  if (motif === 'non éprouvé : node_modules absent' || motif === 'non éprouvé : dist/ absent (compiler d\'abord)') { t.skip(motif); return; }
  const { traduisErreur } = require(path.join(racine, 'dist', 'mcp', 'erreurs.js'));
  const brut = 'locator.click: Timeout 3000ms exceeded.\nCall log:\n\u001b[2m  - waiting for locator(\'#x\')\u001b[22m\n\u001b[2m    - locator resolved to hidden <p></p>\u001b[22m\n';
  const { message } = traduisErreur(new Error(brut));
  assert.ok(!message.includes('\u001b'), message);
  assert.match(message, /^locator\.click: Timeout 3000ms exceeded\./);
  assert.match(message, /locator resolved to hidden/);
});

test('premier visible : agent_wait_for et agent_read_text prennent le premier paragraphe visible et le disent', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/caches.html');
  const w = await c.appelle('agent_wait_for', { selector: '#article p', timeoutMs: 3000 });
  assert.strictEqual(w.erreur, false, JSON.stringify(w.donnees));
  assert.strictEqual(w.donnees.cible.count, 3);
  assert.strictEqual(w.donnees.cible.visibles, 2);
  const r = await c.appelle('agent_read_text', { selector: '#article p' });
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.strictEqual(r.donnees.text, 'Premier paragraphe visible.');
  assert.strictEqual(r.donnees.cible.visible, true);
  assert.strictEqual(r.donnees.cible.tag, 'p');
});

test('élément remplacé : agent_press avec le sélecteur échoue vite avec un diagnostic ; sans sélecteur la touche va au champ actif', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/remplace.html');
  const f = await c.appelle('agent_fill', { selector: '#recherche', value: 'Paris' });
  assert.strictEqual(f.erreur, false, JSON.stringify(f.donnees));
  const p = await c.appelle('agent_press', { selector: '#recherche', key: 'Enter', timeoutMs: 1500 });
  assert.strictEqual(p.erreur, true);
  assert.ok(p.duree < 1500 + 1000 + 1500, `échec en ${p.duree} ms`);
  assert.match(p.donnees.error, /0 élément\(s\) en tout/);
  assert.strictEqual(p.donnees.details.trouves, 0);
  sansAnsi(p);
  const ok = await c.appelle('agent_press', { key: 'Enter' });
  assert.strictEqual(ok.erreur, false, JSON.stringify(ok.donnees));
  const lu = await c.appelle('agent_read_text', { selector: '#envoye' });
  assert.match(lu.donnees.text, /Paris/);
});

test('cadres et ombres : snapshot et map voient le bouton de l ombre ouverte, frame vise l iframe, x/y atteint l ombre fermée', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/ombre.html');
  await c.appelle('agent_wait_for', { selector: '#dans-cadre', frame: 'cadre', timeoutMs: 5000 });
  const s = await c.appelle('agent_snapshot');
  assert.strictEqual(s.erreur, false, JSON.stringify(s.donnees));
  const ligne = String(s.donnees).split('\n').find((l) => /button "Voter pour"/.test(l));
  assert.ok(ligne, `bouton de l'ombre ouverte absent de l'instantané :\n${s.donnees}`);
  const ref = Number(/\[ref=(\d+)\]/.exec(ligne)[1]);
  const clic = await c.appelle('agent_click', { ref });
  assert.strictEqual(clic.erreur, false, JSON.stringify(clic.donnees));
  const carte = await c.appelle('agent_map');
  assert.ok(carte.donnees.elements.some((e) => e.label === 'Voter pour'), 'agent_map ne voit pas le bouton de l ombre ouverte');
  const cadre = await c.appelle('agent_click', { selector: '#dans-cadre', frame: 'cadre' });
  assert.strictEqual(cadre.erreur, false, JSON.stringify(cadre.donnees));
  assert.match(cadre.donnees.cible.cadre, /cadre/);
  const boite = await c.pilote.session.pageSiOuverte().locator('#ferme').boundingBox();
  const ferme = await c.appelle('agent_click', { x: boite.x + 20, y: boite.y + 20 });
  assert.strictEqual(ferme.erreur, false, JSON.stringify(ferme.donnees));
  const journal = await c.appelle('agent_read_text', { selector: '#journal' });
  assert.match(journal.donnees.text, /ouvert;.*ferme;/);
});

test('href : attribute rend la valeur écrite, property l URL résolue ; un résultat vide rend un diagnostic', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/href.html');
  const a = await c.appelle('agent_extract', { selector: '#lien', attribute: 'href' });
  assert.strictEqual(a.donnees.value, '/relatif');
  const p = await c.appelle('agent_extract', { selector: '#lien', property: 'href' });
  assert.strictEqual(p.donnees.value, pages.url('/relatif'));
  const vide = await c.appelle('agent_extract', { selector: '#article > p', all: true, timeoutMs: 500 });
  assert.strictEqual(vide.erreur, true);
  assert.ok(vide.donnees.details && 'trouves' in vide.donnees.details, JSON.stringify(vide.donnees));
});
