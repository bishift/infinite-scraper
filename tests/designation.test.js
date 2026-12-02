// La désignation d'un élément par l'humain (lot 4, E6) : dans une ombre ouverte, le sélecteur rendu retrouve
// l'élément de façon unique par page.locator ; le clic humain est simulé par page.mouse.click. L'annulation par la
// barre rend cancelled. Pages locales, navigateur sans fenêtre ; sinon « non éprouvé ».
const test = require('node:test');
const assert = require('node:assert');
const { manque, clientEnMemoire } = require('./aide/client.js');
const { serveurDePages } = require('./aide/pages.js');

const motif = manque();
let pages;
let c;

test.before(async () => {
  pages = await serveurDePages();
  pages.route('/deux-posts.html', { corps: '<!doctype html><title>Deux posts</title><my-post></my-post><my-post></my-post><script>customElements.define("my-post", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<button>Voter</button>"; } });</script>' });
  if (!motif) c = await clientEnMemoire();
});
test.after(async () => { await c?.ferme(); await pages?.ferme(); });

const page = () => c.pilote.session.pageSiOuverte();
const armee = () => page().waitForFunction(() => window.__aisBarre__ && window.__aisBarre__.etat() && window.__aisBarre__.etat().mode === 'designation', null, { timeout: 5000 });

test('désignation dans une ombre ouverte : sélecteur unique qui retrouve l élément, coordonnées du clic', async (t) => {
  if (motif) { t.skip(motif); return; }
  await c.appelle('agent_open', { url: pages.url('/deux-posts.html'), sessionName: 'essai-tests' });
  const choix = c.appelle('agent_pick_element', { prompt: 'Désigner le second bouton', timeoutMs: 20000 });
  await armee();
  const boite = await page().locator('my-post').nth(1).locator('button').boundingBox();
  await page().mouse.click(boite.x + boite.width / 2, boite.y + boite.height / 2);
  const r = await choix;
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.ok(r.donnees.selector, JSON.stringify(r.donnees));
  assert.strictEqual(await page().locator(r.donnees.selector).count(), 1, `sélecteur non unique : ${r.donnees.selector}`);
  const memeBoite = await page().locator(r.donnees.selector).boundingBox();
  assert.deepStrictEqual(memeBoite, boite);
  assert.ok(r.donnees.clic && typeof r.donnees.clic.x === 'number');
});

test('désignation annulée par le bouton de la barre', async (t) => {
  if (motif) { t.skip(motif); return; }
  await c.appelle('agent_open', { url: pages.url('/deux-posts.html'), sessionName: 'essai-tests' });
  const choix = c.appelle('agent_pick_element', { timeoutMs: 20000 });
  await armee();
  c.pilote.barre.geste('annule_designation');
  const r = await choix;
  assert.strictEqual(r.donnees.cancelled, true, JSON.stringify(r.donnees));
});
