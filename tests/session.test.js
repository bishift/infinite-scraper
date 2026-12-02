// La session pilotée et la file des appels du serveur MCP (lot 2 : E3, E11, E12, E13, E14), éprouvées par un client MCP
// en mémoire sur des pages locales, navigateur sans fenêtre. Sans node_modules, dist/ ou Chromium : « non éprouvé ».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { manque, clientEnMemoire, racine } = require('./aide/client.js');
const { serveurDePages } = require('./aide/pages.js');

const motif = manque();
const SESSION = 'essai-tests';
let pages;

test.before(async () => { pages = await serveurDePages(); });
test.after(async () => { await pages?.ferme(); });

async function avecClient(t, corps) {
  if (motif) { t.skip(motif); return; }
  const c = await clientEnMemoire();
  try { await corps(c); } finally { await c.ferme(); }
}

test('un outil envoyé pendant agent_open attend l ouverture, puis répond avec l URL ouverte', (t) => avecClient(t, async ({ appelle }) => {
  const ouverture = appelle('agent_open', { url: pages.url('/simple.html'), sessionName: SESSION });
  const info = appelle('agent_page_info');
  const [o, i] = await Promise.all([ouverture, info]);
  assert.strictEqual(o.erreur, false, JSON.stringify(o.donnees));
  assert.strictEqual(i.erreur, false, JSON.stringify(i.donnees));
  assert.match(i.donnees.url, /simple\.html$/);
}));

test('deux agent_open simultanés ne lancent qu un navigateur', (t) => avecClient(t, async ({ appelle, pilote }) => {
  const [a, b] = await Promise.all([
    appelle('agent_open', { url: pages.url('/simple.html'), sessionName: SESSION }),
    appelle('agent_open', { url: pages.url('/simple.html'), sessionName: SESSION }),
  ]);
  assert.strictEqual(a.erreur, false, JSON.stringify(a.donnees));
  assert.strictEqual(b.erreur, false, JSON.stringify(b.donnees));
  assert.strictEqual(pilote.session.lancements, 1);
}));

// La file range déjà deux agent_open l'un après l'autre ; la promesse d'ouverture partagée doit tenir aussi sans elle
// (une lecture hors file, un futur outil) : la session est appelée directement, deux fois en même temps.
test('deux ouvertures simultanées de la session, sans la file (comme deux agent_open), ne lancent qu un navigateur', (t) => avecClient(t, async ({ pilote }) => {
  const [a, b] = await Promise.all([pilote.session.ouvre(SESSION), pilote.session.ouvre(SESSION)]);
  assert.strictEqual(a.navigateur, b.navigateur);
  assert.strictEqual(pilote.session.lancements, 1);
}));

test('deux actions envoyées ensemble s exécutent dans l ordre d arrivée, sans chevauchement', (t) => avecClient(t, async ({ appelle, pilote }) => {
  await appelle('agent_open', { url: pages.url('/simple.html'), sessionName: SESSION });
  pilote.file.journal.length = 0;
  const [f, c] = await Promise.all([
    appelle('agent_fill', { selector: '#champ', value: 'bonjour' }),
    appelle('agent_click', { selector: '#bouton' }),
  ]);
  assert.strictEqual(f.erreur, false, JSON.stringify(f.donnees));
  assert.strictEqual(c.erreur, false, JSON.stringify(c.donnees));
  assert.deepStrictEqual(pilote.file.journal, ['debut agent_fill', 'fin agent_fill', 'debut agent_click', 'fin agent_click']);
  const page = pilote.session.pageSiOuverte();
  assert.deepStrictEqual(await page.evaluate(() => window.journal), ['clic:bonjour']);
}));

test('l onglet piloté fermé par l humain pendant une attente : message clair, puis l onglet restant est piloté', (t) => avecClient(t, async ({ appelle, pilote }) => {
  await appelle('agent_open', { url: pages.url('/simple.html'), sessionName: SESSION });
  const autre = await pilote.session.navigateur.context.newPage();
  await autre.goto(pages.url('/simple.html?autre'));
  const pilotee = pilote.session.pageSiOuverte();
  const attente = appelle('agent_wait_for', { selector: '#jamais', timeoutMs: 20000 });
  await new Promise((r) => setTimeout(r, 300));
  await pilotee.close();
  const r = await attente;
  assert.strictEqual(r.erreur, true);
  assert.match(r.donnees.error, /ferm/);
  const info = await appelle('agent_page_info');
  assert.strictEqual(info.erreur, false, JSON.stringify(info.donnees));
  assert.match(info.donnees.url, /\?autre$/);
  assert.strictEqual(pilote.session.lancements, 1, 'les onglets restants ne doivent pas être détruits par une relance');
}));

test('navigateur arrêté hors du serveur : la session est perdue et le dit, puis agent_open relance proprement', (t) => avecClient(t, async ({ appelle, pilote }) => {
  await appelle('agent_open', { url: pages.url('/simple.html'), sessionName: SESSION });
  await pilote.session.navigateur.browser.close();
  const r = await appelle('agent_page_info');
  assert.strictEqual(r.erreur, true);
  assert.match(r.donnees.error, /agent_open/);
  assert.strictEqual(pilote.session.etat, 'perdue');
  const o = await appelle('agent_open', { url: pages.url('/simple.html'), sessionName: SESSION });
  assert.strictEqual(o.erreur, false, JSON.stringify(o.donnees));
  assert.strictEqual(pilote.session.lancements, 2);
}));

test('annulation par le client : l appel en attente n est jamais exécuté, l appel en cours rend la main', (t) => avecClient(t, async ({ appelle, pilote }) => {
  await appelle('agent_open', { url: pages.url('/simple.html'), sessionName: SESSION });
  pilote.file.journal.length = 0;
  const enCours = new AbortController();
  const enAttente = new AbortController();
  const a = appelle('agent_wait_for', { selector: '#jamais', timeoutMs: 3000 }, { signal: enCours.signal }).catch((e) => ({ rejet: e }));
  const b = appelle('agent_click', { selector: '#bouton' }, { signal: enAttente.signal }).catch((e) => ({ rejet: e }));
  await new Promise((r) => setTimeout(r, 200));
  enAttente.abort();
  enCours.abort();
  const [ra, rb] = await Promise.all([a, b]);
  assert.ok(ra.rejet && rb.rejet, 'le client doit voir ses deux appels annulés');
  // la file rend la main à la fin réelle de l'attente (3 s au plus), puis un nouvel appel passe
  const info = await appelle('agent_reload');
  assert.strictEqual(info.erreur, false, JSON.stringify(info.donnees));
  assert.ok(!pilote.file.journal.includes('debut agent_click'), `agent_click a été exécuté : ${pilote.file.journal}`);
  assert.deepStrictEqual(await pilote.session.pageSiOuverte().evaluate(() => window.journal), []);
}));

test('agent_save_session sans nom écrit dans le fichier de la session ouverte', (t) => avecClient(t, async ({ appelle }) => {
  const nom = 'essai-tests-enregistrement';
  const fichier = path.join(racine, 'sessions', `${nom}.json`);
  fs.rmSync(fichier, { force: true });
  await appelle('agent_open', { url: pages.url('/simple.html'), sessionName: nom });
  const r = await appelle('agent_save_session');
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.strictEqual(r.donnees.session, nom);
  assert.ok(fs.existsSync(fichier), `${fichier} absent`);
  const autre = await appelle('agent_open', { url: pages.url('/simple.html'), sessionName: 'un-autre-nom' });
  assert.match(autre.donnees.avertissement, /ignoré/);
  fs.rmSync(fichier, { force: true });
}));
