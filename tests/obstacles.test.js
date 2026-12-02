// Les obstacles (lot 5, E8). D'abord la fonction pure classe() sur des relevés écrits à la main (sans navigateur),
// puis, sur une page locale, un faux CAPTCHA : signalé par agent_open, jamais touché par un outil d'action, et
// agent_wait_for_obstacle qui se résout à sa disparition. Le serveur ne franchit jamais un CAPTCHA.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { manque, clientEnMemoire, racine } = require('./aide/client.js');
const { serveurDePages } = require('./aide/pages.js');

const motif = manque();
const compile = fs.existsSync(path.join(racine, 'dist', 'mcp', 'obstacles.js'));

const base = { url: 'https://exemple.test/p', titre: 'Page', statut: 200, cadres: [], marqueurs: [], extrait: 'Bonjour', cookies: null, motDePasse: false };
const CAS = [
  ['reCAPTCHA par son cadre', { cadres: ['https://www.google.com/recaptcha/api2/anchor?k=1'] }, 'captcha', 'reCAPTCHA'],
  ['reCAPTCHA par son marqueur', { marqueurs: ['.g-recaptcha'] }, 'captcha', 'reCAPTCHA'],
  ['hCaptcha par son cadre', { cadres: ['https://newassets.hcaptcha.com/captcha/v1/x'] }, 'captcha', 'hCaptcha'],
  ['hCaptcha par son marqueur', { marqueurs: ['.h-captcha'] }, 'captcha', 'hCaptcha'],
  ['Turnstile par son cadre', { cadres: ['https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x'] }, 'captcha', 'Cloudflare Turnstile'],
  ['Turnstile par son marqueur', { marqueurs: ['.cf-turnstile'] }, 'captcha', 'Cloudflare Turnstile'],
  ['DataDome', { cadres: ['https://geo.captcha-delivery.com/captcha/?x'] }, 'captcha', 'DataDome'],
  ['Arkose Labs', { cadres: ['https://client-api.arkoselabs.com/fc/gc/'] }, 'captcha', 'Arkose Labs'],
  ['PerimeterX', { marqueurs: ['#px-captcha'] }, 'captcha', 'PerimeterX'],
  ['« Prove your humanity » de Reddit', { extrait: 'Prove your humanity. Please wait...' }, 'captcha', null],
  ['texte français', { extrait: 'Vérifiez que vous êtes humain' }, 'captcha', null],
  ['« Just a moment… » de Cloudflare', { titre: 'Just a moment...', statut: 403 }, 'defi', 'Cloudflare'],
  ['« Attention Required! »', { titre: 'Attention Required! | Cloudflare' }, 'defi', 'Cloudflare'],
  ['403 sans marqueur', { statut: 403, extrait: 'Forbidden' }, 'inconnu', null],
  ['429 sans marqueur', { statut: 429, extrait: 'Too many requests' }, 'inconnu', null],
  ['bannière OneTrust', { cookies: { fournisseur: 'OneTrust', refus: '#onetrust-reject-all-handler' } }, 'cookies', 'OneTrust'],
  ['bannière Didomi', { cookies: { fournisseur: 'Didomi', refus: '#didomi-notice-disagree-button' } }, 'cookies', 'Didomi'],
  ['bannière sans fournisseur connu', { cookies: { fournisseur: null, refus: 'text=Tout refuser' } }, 'cookies', null],
  ['page de connexion', { motDePasse: true }, 'connexion', null],
  ['page ordinaire', {}, null, null],
  // Relevé réel d'un article Reddit le 2 décembre 2026, après le défi : un reCAPTCHA invisible veille sans rien demander.
  ['reCAPTCHA invisible sur une page ordinaire', { cadres: ['https://www.google.com/recaptcha/enterprise/anchor?ar=1&k=x&size=invisible&cb=y'] }, null, null],
  ['reCAPTCHA invisible, mais défi ouvert (bframe)', { cadres: ['https://www.google.com/recaptcha/enterprise/anchor?k=x&size=invisible', 'https://www.google.com/recaptcha/enterprise/bframe?k=x'] }, 'captcha', 'reCAPTCHA'],
  ['page ordinaire en 200 avec le mot captcha dans une URL de lien', { extrait: 'Article sur les captchas' }, null, null],
];

for (const [nom, champs, sorte, fournisseur] of CAS) {
  test(`classe() : ${nom}`, (t) => {
    if (!compile) { t.skip('non éprouvé : dist/ absent'); return; }
    const { classe } = require(path.join(racine, 'dist', 'mcp', 'obstacles.js'));
    const o = classe({ ...base, ...champs });
    if (sorte === null) { assert.strictEqual(o, null, JSON.stringify(o)); return; }
    assert.ok(o, 'aucun obstacle rendu');
    assert.strictEqual(o.sorte, sorte);
    assert.strictEqual(o.fournisseur, fournisseur);
    if (sorte === 'inconnu') assert.ok(o.extrait, 'un obstacle inconnu doit porter son extrait');
  });
}

test('obstacle-nomme-ou-inconnu : tout relevé en 403 ou 429 rend un obstacle', (t) => {
  if (!compile) { t.skip('non éprouvé : dist/ absent'); return; }
  const { classe } = require(path.join(racine, 'dist', 'mcp', 'obstacles.js'));
  for (const statut of [403, 429]) {
    for (const champs of [{}, { titre: 'Titre quelconque' }, { marqueurs: ['.g-recaptcha'] }, { cookies: { fournisseur: 'OneTrust', refus: null } }]) {
      const o = classe({ ...base, ...champs, statut });
      assert.ok(o && o.sorte !== 'cookies', `statut ${statut} avec ${JSON.stringify(champs)} : ${JSON.stringify(o)}`);
    }
  }
});

let pages;
let c;
test.before(async () => {
  pages = await serveurDePages();
  pages.route('/defi.html', { corps: '<!doctype html><title>Défi</title><div class="g-recaptcha" style="width:300px;height:80px;background:#eee"><button id="dans-defi">Je ne suis pas un robot</button></div><button id="leve" onclick="document.querySelector(\'.g-recaptcha\').remove()">lever (test)</button>' });
  if (!motif) c = await clientEnMemoire();
});
test.after(async () => { await c?.ferme(); await pages?.ferme(); });

test('captcha-jamais-touche : agent_open signale le faux CAPTCHA et un clic dedans est refusé ; l attente se résout à sa disparition', async (t) => {
  if (motif) { t.skip(motif); return; }
  const o = await c.appelle('agent_open', { url: pages.url('/defi.html'), sessionName: 'essai-tests' });
  assert.strictEqual(o.erreur, false, JSON.stringify(o.donnees));
  assert.strictEqual(o.donnees.obstacle && o.donnees.obstacle.sorte, 'captcha', JSON.stringify(o.donnees));
  const clic = await c.appelle('agent_click', { selector: '#dans-defi' });
  assert.strictEqual(clic.erreur, true, 'un clic dans un CAPTCHA doit être refusé');
  assert.match(clic.donnees.error, /CAPTCHA/);
  const vu = await c.pilote.session.pageSiOuverte().evaluate(() => document.querySelector('#dans-defi') !== null);
  assert.ok(vu);
  const attente = c.appelle('agent_wait_for_obstacle', { timeoutMs: 15000 });
  await new Promise((r) => setTimeout(r, 500));
  // l'humain résout : ici, le test retire le marqueur dans la page
  await c.pilote.session.pageSiOuverte().evaluate(() => document.querySelector('.g-recaptcha').remove());
  const r = await attente;
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.strictEqual(r.donnees.etat, 'leve');
});
