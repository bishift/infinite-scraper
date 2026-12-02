// Les actions qui disent ce qu'elles ont provoqué (lot 3 : E10, E16) : nouvel onglet, fenêtre surgissante,
// navigation, dialogue et sa réponse, téléchargement ; défilement d'un chargement infini ; téléversement.
// Pages locales, navigateur sans fenêtre ; sans node_modules, dist/ ou Chromium : « non éprouvé ».
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { manque, clientEnMemoire } = require('./aide/client.js');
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

test('un clic qui ouvre un nouvel onglet le dit, avec son index ; la fenêtre surgissante aussi', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/liens.html');
  const r = await c.appelle('agent_click', { selector: '#blank' });
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.strictEqual(r.donnees.nouveauxOnglets.length, 1, JSON.stringify(r.donnees));
  assert.match(r.donnees.nouveauxOnglets[0].url, /\?blank$/);
  assert.strictEqual(r.donnees.nouveauxOnglets[0].index, 1);
  const s = await c.appelle('agent_click', { selector: '#popup' });
  assert.match(s.donnees.nouveauxOnglets[0].url, /\?popup$/);
  await c.appelle('agent_close_tab', { index: 2 });
  await c.appelle('agent_close_tab', { index: 1 });
});

test('un clic qui navigue rend la nouvelle URL et le titre après chargement', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/liens.html');
  const r = await c.appelle('agent_click', { selector: '#interne' });
  assert.strictEqual(r.donnees.navigation, true);
  assert.match(r.donnees.url, /\?interne$/);
  assert.strictEqual(r.donnees.titre, 'Page simple');
});

test('les dialogues sont signalés avec la réponse donnée, selon la politique', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/liens.html');
  const a = await c.appelle('agent_click', { selector: '#alerte' });
  assert.deepStrictEqual(a.donnees.dialogues.map((d) => [d.type, d.message, d.reponse]), [['alert', 'Attention', 'refusée']]);
  await c.appelle('agent_dialog_policy', { policy: 'accepter' });
  const o = await c.appelle('agent_click', { selector: '#confirme' });
  assert.strictEqual(o.donnees.dialogues[0].reponse, 'acceptée');
  const lu = await c.appelle('agent_read_text', { selector: '#r' });
  assert.strictEqual(lu.donnees.text, 'oui');
  await c.appelle('agent_dialog_policy', { policy: 'refuser' });
});

test('un clic qui télécharge le dit', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/liens.html');
  const r = await c.appelle('agent_click', { selector: '#telecharge' });
  assert.strictEqual(r.donnees.telechargements.length, 1, JSON.stringify(r.donnees));
  assert.strictEqual(r.donnees.telechargements[0].nom, 'fichier.txt');
});

test('agent_scroll fait venir 30 nouveaux éléments d un chargement infini', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/infini.html');
  const r = await c.appelle('agent_scroll', { untilSelector: '.element', count: 30, timeoutMs: 20000 });
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.ok(r.donnees.ajoutes >= 30, JSON.stringify(r.donnees));
  assert.strictEqual(r.donnees.finAtteinte, false);
});

test('agent_upload remplit un champ fichier ; agent_type tape touche par touche', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/href.html');
  const u = await c.appelle('agent_upload', { selector: '#fichier', files: [path.join(__dirname, 'pages', 'fichier.txt')] });
  assert.strictEqual(u.erreur, false, JSON.stringify(u.donnees));
  const lu = await c.appelle('agent_read_text', { selector: '#nom-fichier' });
  assert.strictEqual(lu.donnees.text, 'fichier.txt');
  await c.appelle('agent_fill', { selector: '#champ', value: '' });
  const ty = await c.appelle('agent_type', { selector: '#champ', text: 'abc', delayMs: 5 });
  assert.strictEqual(ty.erreur, false, JSON.stringify(ty.donnees));
  const v = await c.appelle('agent_extract', { selector: '#champ', property: 'value' });
  assert.strictEqual(v.donnees.value, 'abc');
});
