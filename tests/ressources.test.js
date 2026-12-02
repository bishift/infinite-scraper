// Le fichier original d'une image (lot 5, E7), sur des pages locales : image protégée par le référent, visionneuse
// HTML à la place de l'image, srcset et lien vers l'original. Les octets enregistrés sont ceux servis (sha256).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { manque, clientEnMemoire } = require('./aide/client.js');
const { serveurDePages } = require('./aide/pages.js');
const { png } = require('./aide/image.js');

const motif = manque();
const sha = (b) => createHash('sha256').update(b).digest('hex');
const PETITE = png(8, 8, [200, 30, 30]);
const GRANDE = png(64, 48, [30, 30, 200]);
const ORIGINALE = png(120, 90, [30, 160, 60]);
const PROTEGEE = png(16, 16, [90, 90, 90]);
let pages;
let c;
let dossier;

test.before(async () => {
  pages = await serveurDePages();
  dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'ais-ressources-'));
  const image = (corps) => ({ entetes: { 'content-type': 'image/png' }, corps });
  // servie seulement avec le bon référent (403 sinon), comme une image de CDN protégée
  pages.route('/protegee.png', (req) => ((req.headers.referer || '').includes('/galerie.html') ? image(PROTEGEE) : { statut: 403, corps: 'interdit' }));
  // une visionneuse : du HTML quand Accept contient text/html, l'image sinon (comme i.redd.it)
  pages.route('/visionneuse.png', (req) => (/text\/html/.test(req.headers.accept || '') ? { corps: '<!doctype html><html><body>visionneuse</body></html>' } : image(GRANDE)));
  pages.route('/petite.png', image(PETITE));
  pages.route('/grande.png', image(GRANDE));
  pages.route('/originale.png', image(ORIGINALE));
  // un lien « .jpg » qui rend toujours une page HTML : chaque moyen le refuse, puis l'img du lien est prise
  pages.route('/vue.jpg', { corps: '<!doctype html><html><body>visionneuse</body></html>' });
  pages.route('/galerie.html', { corps: `<!doctype html><title>Galerie</title>
    <img id="protegee" src="/protegee.png">
    <a href="/vue.jpg"><img id="dans-vue" src="/grande.png"></a>
    <a id="lien" href="/originale.png"><img id="dans-lien" src="/petite.png" srcset="/petite.png 1x, /grande.png 2x"></a>
    <img id="srcset" src="/petite.png" srcset="/petite.png 100w, /grande.png 800w" sizes="100px">` });
  if (!motif) c = await clientEnMemoire();
});
test.after(async () => { await c?.ferme(); await pages?.ferme(); fs.rmSync(dossier, { recursive: true, force: true }); });

test('ressource-octets-exacts : image protégée par le référent, octets identiques au fichier servi', async (t) => {
  if (motif) { t.skip(motif); return; }
  await c.appelle('agent_open', { url: pages.url('/galerie.html'), sessionName: 'essai-tests' });
  const r = await c.appelle('agent_save_resource', { selector: '#protegee', destination: path.join(dossier, 'protegee.png') });
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.ok(['reponse_enregistree', 'requete_avec_cookies'].includes(r.donnees.moyen), r.donnees.moyen);
  assert.strictEqual(r.donnees.sha256, sha(PROTEGEE));
  assert.strictEqual(sha(fs.readFileSync(r.donnees.chemin)), sha(PROTEGEE));
  assert.strictEqual(r.donnees.type, 'image/png');
});

test('ressource-octets-exacts : une visionneuse HTML est refusée et un autre moyen rend l image', async (t) => {
  if (motif) { t.skip(motif); return; }
  await c.appelle('agent_open', { url: pages.url('/galerie.html'), sessionName: 'essai-tests' });
  const r = await c.appelle('agent_save_resource', { url: pages.url('/visionneuse.png'), destination: path.join(dossier, 'visionneuse.png') });
  assert.strictEqual(r.erreur, false, JSON.stringify(r.donnees));
  assert.strictEqual(r.donnees.sha256, sha(GRANDE));
  // la requête demande une image (Accept) : la visionneuse rend l'image ; jamais le corps HTML
  assert.ok(!fs.readFileSync(r.donnees.chemin).toString('latin1').includes('<html'));
  const v = await c.appelle('agent_save_resource', { selector: '#dans-vue', destination: path.join(dossier, 'vue.png') });
  assert.strictEqual(v.erreur, false, JSON.stringify(v.donnees));
  assert.strictEqual(v.donnees.sha256, sha(GRANDE));
  const refus = v.donnees.essais.filter((e) => /vue\.jpg$/.test(e.url));
  assert.ok(refus.some((e) => /HTML/.test(e.resultat)) && !refus.some((e) => /réussi/.test(e.resultat)), JSON.stringify(v.donnees.essais));
});

test('un img dans un lien vers l original : l original est pris ; sinon la plus grande entrée de srcset', async (t) => {
  if (motif) { t.skip(motif); return; }
  await c.appelle('agent_open', { url: pages.url('/galerie.html'), sessionName: 'essai-tests' });
  const a = await c.appelle('agent_save_resource', { selector: '#dans-lien', destination: path.join(dossier, 'a.png') });
  assert.strictEqual(a.donnees.sha256, sha(ORIGINALE), JSON.stringify(a.donnees));
  const b = await c.appelle('agent_save_resource', { selector: '#srcset', destination: path.join(dossier, 'b.png') });
  assert.strictEqual(b.donnees.sha256, sha(GRANDE), JSON.stringify(b.donnees));
});
