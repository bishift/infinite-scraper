// La barre de contrôle des pages pilotées (lot 4, E1) : présente dans chaque document du cadre principal, invisible
// aux outils de lecture et aux captures, qui montre l'action en cours jusqu'à sa fin, qui ne bloque pas les clics, et
// qui se masque puis se réaffiche. Pages locales, navigateur sans fenêtre ; sinon « non éprouvé ».
const test = require('node:test');
const assert = require('node:assert');
const { manque, clientEnMemoire } = require('./aide/client.js');
const { serveurDePages } = require('./aide/pages.js');

const motif = manque();
const SESSION = 'essai-tests';
let pages;
let c;

test.before(async () => {
  pages = await serveurDePages();
  pages.route('/retard.html', { corps: '<!doctype html><title>Retard</title><p>avant</p><script>setTimeout(() => { const d = document.createElement("div"); d.id = "tard"; d.textContent = "arrivé"; document.body.appendChild(d); }, 1500);</script>' });
  pages.route('/sous-barre.html', { corps: '<!doctype html><title>Sous la barre</title><style>body{margin:0}</style><button id="haut" style="position:fixed;top:0;left:0;width:100vw;height:40px" onclick="this.textContent=\'touché\'">haut</button>' });
  if (!motif) c = await clientEnMemoire();
});
test.after(async () => { await c?.ferme(); await pages?.ferme(); });

const ouvre = (chemin) => c.appelle('agent_open', { url: pages.url(chemin), sessionName: SESSION });
const page = () => c.pilote.session.pageSiOuverte();
const hotePresent = (p) => p.evaluate(() => !!document.getElementById('ais-barre-hote') && document.getElementById('ais-barre-hote').parentNode === document.documentElement);
const etatDe = (p) => p.evaluate(() => window.__aisBarre__ && window.__aisBarre__.etat());

test('barre-toujours-la : l hôte de la barre est dans chaque document, après une navigation et dans un nouvel onglet', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/simple.html');
  assert.ok(await hotePresent(page()), 'barre absente après agent_open');
  await c.appelle('agent_navigate', { url: pages.url('/caches.html') });
  assert.ok(await hotePresent(page()), 'barre absente après une navigation');
  const n = await c.appelle('agent_new_tab', { url: pages.url('/simple.html') });
  assert.strictEqual(n.erreur, false, JSON.stringify(n.donnees));
  assert.ok(await hotePresent(page()), 'barre absente dans un nouvel onglet');
  await c.appelle('agent_close_tab');
});

test('barre-invisible-a-l-agent : aucun outil de lecture ne rend un texte de la barre', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/simple.html');
  const textes = [];
  textes.push(JSON.stringify((await c.appelle('agent_read_text')).donnees));
  textes.push(JSON.stringify((await c.appelle('agent_snapshot')).donnees));
  textes.push(JSON.stringify((await c.appelle('agent_map')).donnees));
  textes.push(JSON.stringify((await c.appelle('agent_extract', { selector: 'button', all: true, includeHidden: true })).donnees));
  for (const x of textes) assert.ok(!/Infinite Scrapper|Masquer la barre|ais-barre/.test(x), `texte de la barre rendu : ${x.slice(0, 400)}`);
});

test('barre-montre-l-action : pendant une action la barre est en mode action, après elle revient au repos', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/retard.html');
  const p = page();
  // l'élément #tard paraît 1,5 s après le chargement : l'attente est une action en cours
  const attente = c.appelle('agent_wait_for', { selector: '#tard', timeoutMs: 10000 });
  const pendant = await p.waitForFunction(() => window.__aisBarre__ && window.__aisBarre__.etat() && window.__aisBarre__.etat().mode === 'action', null, { timeout: 1400 }).then(() => true, () => false);
  const anime = await p.evaluate(() => document.getElementById('ais-barre-hote') && window.__aisBarre__.etat().texte);
  const r = await attente;
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.ok(pendant, 'la barre n est pas passée en mode action pendant l attente');
  assert.match(String(anime), /wait_for/);
  const apres = await p.waitForFunction(() => window.__aisBarre__.etat().mode !== 'action' && window.__aisBarre__.etat().mode, null, { timeout: 3000 }).then((h) => h.jsonValue());
  assert.strictEqual(apres, 'repos');
  assert.strictEqual(c.pilote.barre.mode, 'repos');
});

test('barre-hors-capture : la zone de la barre dans la capture est celle de la page', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/simple.html');
  const r = await c.appelle('agent_screenshot');
  const image = Buffer.from(r.contenu.find((x) => x.type === 'image').data, 'base64');
  // la barre se raccroche si on la retire du DOM : le témoin la cache par son style
  await page().evaluate(() => document.getElementById('ais-barre-hote').style.setProperty('display', 'none', 'important'));
  const temoin = await page().screenshot();
  await page().evaluate(() => document.getElementById('ais-barre-hote').style.removeProperty('display'));
  assert.ok(image.equals(temoin), 'la capture du serveur diffère de la page sans barre : la barre y paraît');
});

test('un clic sur un bouton de la page situé sous la barre réussit', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/sous-barre.html');
  const r = await c.appelle('agent_click', { selector: '#haut' });
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  const lu = await c.appelle('agent_read_text', { selector: '#haut' });
  assert.strictEqual(lu.donnees.text, 'touché');
});

test('masquer puis réafficher, par l outil et par la poignée', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/simple.html');
  const m = await c.appelle('agent_bar', { visible: false });
  assert.strictEqual(m.erreur, false, JSON.stringify(m.donnees));
  assert.strictEqual((await etatDe(page())).masquee, true);
  const action = await c.appelle('agent_reload');
  assert.strictEqual(action.donnees.barre, 'masquee', 'une action doit rappeler que la barre est masquée');
  await c.appelle('agent_bar', { visible: true });
  assert.strictEqual((await etatDe(page())).masquee, false);
  // par les boutons : masquer (▴) puis la poignée, comme l'humain
  c.pilote.barre.geste('masquer');
  assert.strictEqual(c.pilote.barre.masquee, true);
  c.pilote.barre.geste('reafficher');
  assert.strictEqual(c.pilote.barre.masquee, false);
});

test('agent_wait_for_user se termine sur « Terminé », et rend abandonne sur « Abandonner »', async (t) => {
  if (motif) { t.skip(motif); return; }
  await ouvre('/simple.html');
  const attente = c.appelle('agent_wait_for_user', { message: 'Se connecter puis cliquer Terminé', timeoutMs: 20000 });
  await page().waitForFunction(() => window.__aisBarre__.etat() && window.__aisBarre__.etat().mode === 'attente', null, { timeout: 5000 });
  c.pilote.barre.geste('termine');
  const r = await attente;
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.strictEqual(r.donnees.termine, true);
  const attente2 = c.appelle('agent_wait_for_user', { message: 'Encore', timeoutMs: 20000 });
  await page().waitForFunction(() => window.__aisBarre__.etat() && window.__aisBarre__.etat().mode === 'attente', null, { timeout: 5000 });
  c.pilote.barre.geste('abandonne');
  const r2 = await attente2;
  assert.strictEqual(r2.donnees.abandonne, true);
});
