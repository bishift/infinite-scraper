// RD-0597: scenarios of a page. Targets are named by role and label (they survive a change of layout), extracted values
// get readable names, a scenario is saved for its page address, checked headless with its result and the pictures of
// a failure, and a challenge page ends the play with « obstacle ». Local pages, headless browser; else « non éprouvé ».
//   node tests/lance.js tests/scenarios.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');

const racine = path.join(__dirname, '..');
// the scenarios are written under the current folder (data/macros, data/resultats): a throwaway one, set before any
// module of dist/ computes its paths
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scenarios-'));
process.chdir(tmp);

const test = require('node:test');
const assert = require('node:assert');
const { serveurDePages } = require('./aide/pages.js');

function manque() {
  if (!fs.existsSync(path.join(racine, 'dist', 'scenarios', 'jeu.js'))) return 'non éprouvé : dist/ absent (compiler d\'abord)';
  if (!fs.existsSync(path.join(racine, 'node_modules', 'playwright'))) return 'non éprouvé : node_modules absent';
  require(path.join(racine, 'dist', 'navigateurs.js'));
  const navigateurs = require(path.join(racine, 'scripts', 'navigateurs.js'));
  if (navigateurs.canalNavigateur(racine) === 'chromium' && !navigateurs.chromiumPresent(racine)) return 'non éprouvé : navigateur absent';
  return null;
}
// the tests without a browser need only dist/
const motifDist = fs.existsSync(path.join(racine, 'dist', 'scenarios', 'jeu.js')) ? null : 'non éprouvé : dist/ absent';
const motif = motifDist || manque();
const d = (f) => require(path.join(racine, 'dist', f));

const PAGE_V1 = `<!doctype html><title>Library</title><h1>Library</h1>
<div><div><div><label for="n">Name</label><input id="n"></div></div></div>
<div><div><button id="b1"><span>Add</span></button><button>Cancel</button></div></div>
<h2>Books</h2><ul id="l"></ul>
<dl><dt>Price</dt><dd id="prix">£12.00</dd></dl>
<script>document.getElementById('b1').onclick=()=>{const li=document.createElement('li');li.textContent='Added: '+document.getElementById('n').value;document.getElementById('l').append(li)}</script>`;
// the same page after a change of layout: other wrappers, other order, no id on the button, the field's id changed
const PAGE_V2 = `<!doctype html><title>Library</title><main><section><h1>Library</h1>
<form onsubmit="return false"><p><button type="button" class="c">Cancel</button><button type="button" class="a"><b>Add</b></button></p>
<p><label>Name <input name="nom"></label></p></form>
<h2>Books</h2><ol id="l"></ol></section></main>
<script>document.querySelector('.a').onclick=()=>{const li=document.createElement('li');li.textContent='Added: '+document.querySelector('input').value;document.getElementById('l').append(li)}</script>`;
// a page where the button changed its name: the check must fail on that step
const PAGE_CASSEE = PAGE_V1.replace('<span>Add</span>', '<span>Insert</span>').replace('id="b1"', 'id="autre"');
const DEFI = '<!doctype html><title>Just a moment...</title><p>Checking your browser before accessing the site.</p>';

let pages, navigateur;
const config = { baseUrl: '', headless: true, sessionName: 'essai-scenarios', outputDir: 'output', serverPort: 0 };

test.before(async () => {
  if (motifDist) return;
  pages = await serveurDePages();
  pages.route('/v1.html', { corps: PAGE_V1 });
  pages.route('/v2.html', { corps: PAGE_V2 });
  pages.route('/defi.html', { corps: DEFI });
  d('navigateurs.js');
  navigateur = await d('browser/launcher.js').lanceNavigateur(true);
});
test.after(async () => { await navigateur?.close(); await pages?.ferme(); process.chdir(racine); fs.rmSync(tmp, { recursive: true, force: true }); });

test('cible-par-role : a target is named by role and label, a value by its label or nearest heading', async (t) => {
  if (motif) { t.skip(motif); return; }
  const page = await navigateur.newPage();
  await page.addInitScript({ path: path.join(racine, 'dist', 'browser', 'cible-script.js') });
  await page.goto(pages.url('/v1.html'));
  const r = await page.evaluate(() => ({
    bouton: window.__scraperCible__(document.querySelector('#b1 span')),
    champ: window.__scraperCible__(document.querySelector('#n')),
    prix: window.__scraperNomValeur__(document.querySelector('#prix')),
    livre: (() => { const li = document.createElement('li'); li.textContent = 'x'; document.getElementById('l').append(li); return window.__scraperNomValeur__(li); })(),
  }));
  assert.deepStrictEqual(r.bouton, { par: 'role', role: 'button', nom: 'Add' });
  assert.deepStrictEqual(r.champ, { par: 'role', role: 'textbox', nom: 'Name' });
  assert.strictEqual(r.prix, 'Price');
  assert.strictEqual(r.livre, 'Books');
  await page.close();
});

test('cible-survit-a-la-mise-en-page : steps recorded on one layout replay on another; the CSS paths alone do not', async (t) => {
  if (motif) { t.skip(motif); return; }
  const { attachRecorder } = d('browser/recorder.js');
  const { inferStepsFromEvents } = d('params/inferrer.js');
  const { playSteps } = d('browser/player.js');
  const ctx = await navigateur.newContext();
  const page = await ctx.newPage();
  const evenements = [];
  await attachRecorder(ctx, page, { onEvent: (e) => evenements.push(e) });
  await page.goto(pages.url('/v1.html'));
  await page.locator('#n').pressSequentially('Dupont');
  await page.waitForTimeout(700);   // the recorder writes a field 500 ms after the last key
  await page.locator('#b1 span').click();
  await page.waitForTimeout(200);
  await ctx.close();
  const { steps } = inferStepsFromEvents(evenements);
  const actions = steps.filter((s) => s.action !== 'navigate');
  assert.deepStrictEqual(actions.map((s) => [s.action, s.cible && s.cible.role, s.cible && s.cible.nom]), [['fill', 'textbox', 'Name'], ['click', 'button', 'Add']], JSON.stringify(steps));
  assert.ok(actions.every((s) => s.selector), 'the CSS path stays as the fallback');

  const rejoue = async (pas) => {
    const p = await navigateur.newPage();
    try {
      await playSteps({ page: p, steps: pas.map((s) => (s.action === 'navigate' ? { ...s, url: pages.url('/v2.html') } : s)), params: { name: 'Dupont' }, stepDelay: 0 });
      return await p.locator('#l').textContent();
    } catch (err) { return 'erreur : ' + err.message; } finally { await p.close(); }
  };
  assert.strictEqual(await rejoue(steps), 'Added: Dupont');
  const sansCible = steps.map(({ cible, ...s }) => s);
  assert.match(await rejoue(sansCible), /^erreur/, 'without the role and label, the old CSS path breaks on the new layout');
});

test('nom-de-valeur-lisible : an extracted value is never named after its CSS path', () => {
  if (motifDist) return;
  const { inferStepsFromEvents, nomDeValeur } = d('params/inferrer.js');
  const e = (o) => ({ type: 'extract', url: 'http://x/', tag: 'span', id: null, name: null, value: 'v', label: null, timestamp: 0, ...o });
  assert.strictEqual(nomDeValeur(e({ label: 'Prix TTC', selector: 'div > div > span' })), 'prix_ttc');
  assert.strictEqual(nomDeValeur(e({ selector: 'shreddit-app > div > div > article > h1 > span', cible: { par: 'role', role: 'heading', nom: 'Top posts' } })), 'top_posts');
  assert.strictEqual(nomDeValeur(e({ selector: 'div > div > div:nth-of-type(2) > span', text: 'A very long paragraph that cannot name anything because it is far longer than sixty characters' })), 'value');
  const { steps } = inferStepsFromEvents([e({ selector: 'div > div > div:nth-of-type(2) > article > h1 > span' })]);
  assert.strictEqual(steps[0].resultKey, 'value');
});

test('mot-de-passe-jamais-garde : a password field gives a step without value and a parameter without example', () => {
  if (motifDist) return;
  const { inferStepsFromEvents } = d('params/inferrer.js');
  const { phraseEtape } = d('scenarios/phrases.js');
  const { steps, parameters } = inferStepsFromEvents([{ type: 'fill', url: 'http://x/', tag: 'input', id: 'p', name: null, selector: '#p', value: null, label: 'Password', secret: true, cible: { par: 'role', role: 'textbox', nom: 'Password' }, timestamp: 0 }]);
  assert.strictEqual(steps[0].secret, true);
  assert.strictEqual(parameters[0].example, undefined);
  assert.strictEqual(phraseEtape(steps[0], parameters), 'Type the password in the field "Password"');
  assert.ok(!JSON.stringify(steps).includes('hunter2'));
});

test('captcha-jamais-enregistre : an action inside a CAPTCHA frame is recognised and left out', () => {
  if (motifDist) return;
  const { vientDUnCaptcha } = d('macros/learner.js');
  const e = (url) => ({ type: 'click', url, tag: 'td', id: null, name: null, selector: 'td', value: null, label: null, timestamp: 0 });
  assert.strictEqual(vientDUnCaptcha(e('https://www.google.com/recaptcha/api2/bframe?k=x')), true);
  assert.strictEqual(vientDUnCaptcha(e('https://newassets.hcaptcha.com/captcha/v1/x')), true);
  assert.strictEqual(vientDUnCaptcha(e('https://www.reddit.com/')), false);
});

test('page-du-scenario : the address of a page matches without its fragment, final slash or 127.0.0.1', () => {
  if (motifDist) return;
  const { memePage, slug } = d('scenarios/stockage.js');
  assert.ok(memePage('http://localhost:4321/atelier/coordinateur/page/', 'http://127.0.0.1:4321/atelier/coordinateur/page#x'));
  assert.ok(!memePage('http://localhost:4321/a/', 'http://localhost:4321/b/'));
  assert.ok(memePage('https://books.toscrape.com/*', 'https://books.toscrape.com/catalogue/page-2.html'));
  assert.strictEqual(slug('Ajouter un livre, à Paris !'), 'ajouter-un-livre-a-paris');
});

const attendFin = async (jeu) => { for (let i = 0; i < 300; i++) { const j = jeu.lisJeu(); if (j.etat === 'fini') return j; await new Promise((r) => setTimeout(r, 100)); } throw new Error('the play never ended'); };

test('verification-avec-images : a saved scenario passes, then fails on the changed step with the pages before and after it', async (t) => {
  if (motif) { t.skip(motif); return; }
  const brouillon = d('scenarios/brouillon.js');
  const jeu = d('scenarios/jeu.js');
  const { listePourPage, resultats, dossierImages } = d('scenarios/stockage.js');
  brouillon._remiseAZero(); jeu._remiseAZero();
  const url = pages.url('/livres.html');
  pages.route('/livres.html', { corps: PAGE_V1 });
  const pas = [
    { action: 'navigate', url },
    { action: 'fill', selector: '#n', label: 'Name', value: '{{name}}', cible: { par: 'role', role: 'textbox', nom: 'Name' } },
    { action: 'click', selector: '#b1', label: null, cible: { par: 'role', role: 'button', nom: 'Add' } },
  ];
  brouillon._revue(url, pas, [{ name: 'name', label: 'Name', type: 'string', example: 'Dupont' }], [{ sorte: 'texte', texte: 'Added: Dupont', origine: 'personne' }]);
  const r = brouillon.sauve({ titre: 'Add a book' });
  assert.deepStrictEqual(r, { ok: true, nom: 'add-a-book' });
  // a second draft never overwrites it
  brouillon._revue(url, pas, [], []);
  assert.strictEqual(brouillon.sauve({ titre: 'Add a book' }).code, 409);
  brouillon.abandonne();
  assert.deepStrictEqual(listePourPage(url.replace('127.0.0.1', 'localhost')).map((s) => [s.nom, s.etapes, s.dernier]), [['add-a-book', 3, null]]);

  assert.deepStrictEqual(jeu.joue('add-a-book', 'verifie', config), { ok: true });
  assert.strictEqual(jeu.joue('add-a-book', 'verifie', config).code, 409, 'one play at a time');
  const bon = await attendFin(jeu);
  assert.strictEqual(bon.resultat.statut, 'passe', JSON.stringify(bon.resultat));

  pages.route('/livres.html', { corps: PAGE_CASSEE });
  assert.deepStrictEqual(jeu.joue('add-a-book', 'verifie', config), { ok: true }, 'a play asked when the last one said it ended is accepted');
  const mauvais = await attendFin(jeu);
  assert.strictEqual(mauvais.resultat.statut, 'echoue', JSON.stringify(mauvais.resultat));
  assert.strictEqual(mauvais.resultat.etape, 2);
  assert.strictEqual(mauvais.resultat.phrase, 'Click the button "Add"');
  for (const f of [mauvais.resultat.avant, mauvais.resultat.apres]) assert.ok(f && fs.existsSync(path.join(dossierImages('add-a-book'), f)), `picture ${f}`);
  assert.strictEqual(listePourPage(url)[0].dernier.statut, 'echoue');
  assert.strictEqual(resultats('add-a-book').length, 2);
});

test('obstacle-rend-la-main : a challenge page ends the check with « obstacle », never passed', async (t) => {
  if (motif) { t.skip(motif); return; }
  const brouillon = d('scenarios/brouillon.js');
  const jeu = d('scenarios/jeu.js');
  brouillon._remiseAZero(); jeu._remiseAZero();
  brouillon._revue(pages.url('/defi.html'), [{ action: 'navigate', url: pages.url('/defi.html') }], [], []);
  assert.ok(brouillon.sauve({ titre: 'Behind a challenge' }).ok);
  assert.deepStrictEqual(jeu.joue('behind-a-challenge', 'verifie', config), { ok: true });
  const fin = await attendFin(jeu);
  assert.strictEqual(fin.resultat.statut, 'obstacle', JSON.stringify(fin.resultat));
  assert.match(fin.resultat.erreur, /hands over to you/);
});
