// The example scenarios (RD-0597): recorded through the real recorder (the script injected in the page, its « ✔ Expect »
// button, the inference of steps), with Playwright's hands instead of a person's, then saved for their page and checked.
// One on a page of our own (WNeyeN, http://localhost:4329/app/), one on a site made for scraping practice
// (books.toscrape.com). A CAPTCHA or a challenge is never a target: the check stops on it (« obstacle »).
//   node scripts/exemples-scenarios.js [wneyen|livres]...      (default: both; compile first: npm run build)
// The scenarios are written in data/macros/ of the current folder; run it from the root of the repository.
const path = require('path');
const racine = path.resolve(__dirname, '..');
require(path.join(racine, 'dist', 'navigateurs.js'));
const { lanceNavigateur } = require(path.join(racine, 'dist', 'browser', 'launcher.js'));
const { attachRecorder } = require(path.join(racine, 'dist', 'browser', 'recorder.js'));
const { inferStepsFromEvents } = require(path.join(racine, 'dist', 'params', 'inferrer.js'));
const brouillon = require(path.join(racine, 'dist', 'scenarios', 'brouillon.js'));
const jeu = require(path.join(racine, 'dist', 'scenarios', 'jeu.js'));
const { phraseEtape, phraseVerification } = require(path.join(racine, 'dist', 'scenarios', 'phrases.js'));
const { loadMacro, deleteMacro } = require(path.join(racine, 'dist', 'macros', 'store.js'));

const pose = (ms) => new Promise((r) => setTimeout(r, ms));
/** « ✔ Expect » in the recorder's bar, then the element that must be there at the end. */
async function attends(page, loc) {
  await page.locator('#__scraper_expect_btn__').click();
  await loc.click();
  await pose(300);
}

const EXEMPLES = {
  wneyen: {
    titre: 'Example: switch WNeyeN to English',
    url: 'http://localhost:4329/app/',
    async gestes(page) {
      await page.getByRole('button', { name: 'EN', exact: true }).click();
      await pose(800);
      await attends(page, page.getByRole('heading', { level: 1 }));
    },
  },
  livres: {
    titre: 'Example: price of a travel book (books.toscrape.com)',
    url: 'https://books.toscrape.com/',
    async gestes(page) {
      await page.getByRole('link', { name: 'Travel', exact: true }).click();
      await page.waitForLoadState('load');
      await page.locator('h3 a', { hasText: 'Only the Himalayas' }).click();
      await page.waitForLoadState('load');
      await pose(500);
      // « Capture value » on the price of the product table: the value is named after its row, « Price (incl. tax) »
      await page.locator('#__scraper_capture_btn__').click();
      await page.locator('table tr:has(th:text-is("Price (incl. tax)")) td').click();
      await pose(300);
      await attends(page, page.locator('.product_main .price_color'));
    },
  },
};

async function enregistre(nom, ex) {
  const navigateur = await lanceNavigateur(true);
  const ctx = await navigateur.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  const evenements = [];
  await attachRecorder(ctx, page, { onEvent: (e) => { if (!['stop', 'pause', 'etat'].includes(e.type)) evenements.push(e); } });
  await page.goto(ex.url, { waitUntil: 'load' });
  await pose(800);
  await ex.gestes(page);
  await pose(700);
  const h1 = await page.evaluate(() => (document.querySelector('h1')?.textContent || '').replace(/\s+/g, ' ').trim() || null);
  const derniere = { url: page.url(), titre: await page.title(), titrePrincipal: h1 };
  await navigateur.close();
  const { steps, parameters, checks } = inferStepsFromEvents(evenements);
  const proposees = brouillon.fusionne(checks, brouillon.proposees(ex.url, derniere)).slice(checks.length);
  console.log(`\n${nom} — ${steps.length} steps, ${checks.length} check(s) marked, ${proposees.length} proposed:`);
  steps.forEach((s, i) => console.log(`  ${i + 1}. ${phraseEtape(s, parameters)}`));
  [...checks, ...proposees].forEach((v) => console.log(`  ✔ ${phraseVerification(v)}`));
  brouillon._remiseAZero();
  brouillon._revue(ex.url, steps, parameters, [...checks, ...proposees]);
  const ancien = require(path.join(racine, 'dist', 'scenarios', 'stockage.js')).slug(ex.titre);
  if (loadMacro(ancien)) deleteMacro(ancien);
  const r = brouillon.sauve({ titre: ex.titre });
  if (!r.ok) throw new Error(r.erreur);
  return r.nom;
}

async function verifie(nom) {
  const config = { baseUrl: '', headless: true, sessionName: 'exemples-scenarios', outputDir: 'output', serverPort: 0 };
  const d = jeu.joue(nom, 'verifie', config);
  if (!d.ok) throw new Error(d.erreur);
  for (;;) { const j = jeu.lisJeu(); if (j.etat === 'fini') return j.resultat; await pose(200); }
}

(async () => {
  const choisis = process.argv.slice(2).filter((a) => EXEMPLES[a]);
  let echecs = 0;
  for (const nom of choisis.length ? choisis : Object.keys(EXEMPLES)) {
    try {
      const fichier = await enregistre(nom, EXEMPLES[nom]);
      const r = await verifie(fichier);
      console.log(`  check: ${r.statut}${r.erreur ? ` — ${r.erreur}` : ''}${r.phrase ? ` (step: ${r.phrase})` : ''}  → data/macros/${fichier}.json`);
      if (r.statut !== 'passe') echecs++;
    } catch (err) {
      echecs++;
      console.log(`  ${nom}: ${err.message}`);
    }
  }
  process.exit(echecs ? 1 : 0);
})();
